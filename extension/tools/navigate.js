/**
 * Navigation and waiting.
 *
 * Waiting is where naive automation breaks. A fixed sleep is either too short
 * (flaky) or too long (slow). These waits poll a real condition with a deadline
 * and return *why* they finished, so the agent can reason about it.
 */

import { send, COMMAND_TIMEOUT_MS, evaluate as evaluateInPage } from '../lib/cdp.js';
import { clearRefs, resolveRef } from '../lib/refs.js';
import { inWorld, callInWorld } from '../lib/world.js';
import { withLeave } from '../lib/leave.js';
import { levelFor, perform, callSignalFor } from '../lib/humanize.js';
import { createRng, planGap } from '../humanize/index.js';
import { clearBuffers, network, requestsSince } from './observe.js';
import { codedError } from '../lib/errcode.js';
import { clearDiffBases } from './snapshot.js';

/**
 * Every page read here runs in G9BrowserAgent's isolated world (lib/world.js). The idle
 * watcher below is the case that made this matter: it used to hang a
 * MutationObserver and a `window.__g9Idle` object off the page's own window,
 * where the page — and anything fingerprinting it — could see both. In the
 * isolated world it observes the same DOM and is invisible to the page.
 */
const evaluate = (tabId, expression, opts) => inWorld(tabId, expression, opts);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Reset per-page state before leaving a page.
 *
 * Refs were always cleared here; the capture buffers were not, and that made
 * `browser_diagnose` actively misleading. After navigating from a busy site to
 * a fresh page, the health report was still full of the *previous* page's
 * console errors and failed requests, each stamped with the old page's URL and
 * presented as a finding about the new one. An agent reads that and reports a
 * defect that does not exist.
 *
 * Clearing BEFORE `Page.navigate` rather than after is what makes the new
 * page's traffic complete: the main document request is sent by the navigation
 * itself, so anything cleared afterwards would throw that record away.
 */
async function resetPageState(tabId) {
  await clearRefs(tabId);
  await clearBuffers(tabId);
  await clearDiffBases(tabId);
}

/**
 * The post-load human idle (docs/HUMANIZE.md, Gaps between actions): a person looks at a page that has just
 * loaded before they act on it, and an action at millisecond 0 after
 * `load` is one of the cheapest automation signals there is. At the `human`
 * and `stealth` levels the navigation returns only after a pause drawn from
 * the profile (`gaps.afterNavigationMs`, seeded like every other humanized
 * decision); at `off` it returns immediately, exactly as v1 did.
 *
 * The pause is a planGap() plan run through lib/humanize.js perform(), which
 * waits until the plan's `durationMs` (trailing pauses included, F3) in
 * slices and checks Stop between them — a pause sends no input. This used to
 * be a second copy of that wait loop here, because perform() returned at the
 * last step's start and a pause-only plan took no time at all. A Stop during
 * the idle ends the idle only — the navigation itself has already happened.
 */
async function humanIdle(tabId, opts) {
  const { level, profile, seed } = await levelFor(tabId, opts);
  if (level === 'off') return null;
  const plan = planGap(createRng(seed), profile, { after: 'navigation' });
  if (!(plan.durationMs > 0)) return null;
  const started = Date.now();
  try {
    await perform(tabId, plan, { track: false });
  } catch (err) {
    if (err?.halted) return { humanIdleMs: Math.min(plan.durationMs, Date.now() - started), humanIdleInterrupted: true, seed };
    throw err;
  }
  return { humanIdleMs: plan.durationMs, seed };
}

/** Idle only after a load that actually settled; after a timeout there is nothing to look at yet. */
async function settleLikeAPerson(tabId, settled, opts) {
  if (settled.timedOut) return {};
  return (await humanIdle(tabId, opts)) ?? {};
}

/**
 * The budget of the navigation COMMAND itself: the call's own deadline, never less than an ordinary
 * command's.
 *
 * `Page.navigate` answers when the navigation commits — once the server's response headers have
 * arrived (measured: an 8 s and a 25 s header delay returned after 8.0 s and 25.0 s). Its duration
 * is the server's time to first byte, not the browser's. It used to get the generic 20 s budget
 * meant for stuck commands: a goto with timeoutMs 45000–90000 to a server that took 25 s failed at
 * 20 s as "stuck rather than slow — the browser never answered" (live round 3: 4/59 public pages,
 * and a cold staging server), while `timeoutMs` only bounded the load wait that came after.
 * `timeoutMs` is now the deadline of the whole goto: the command gets it, the load wait gets what
 * is left.
 */
export function navigationBudget(timeoutMs) {
  return Math.max(Number(timeoutMs) > 0 ? Number(timeoutMs) : 0, COMMAND_TIMEOUT_MS);
}

/** What is left of a `timeoutMs` deadline that started at `started` (at least 1 s, to read the state). */
const remainingOf = (started, timeoutMs) => Math.max(1_000, timeoutMs - (Date.now() - started));

export async function navigate(tabId, opts = {}) {
  return withLeave(tabId, opts.leaveWithoutAsking === true, () => goto(tabId, opts));
}

async function goto(tabId, opts) {
  const { url, waitUntil = 'load', timeoutMs = 30_000 } = opts;
  await resetPageState(tabId);
  const started = Date.now();
  const result = await send(tabId, 'Page.navigate', { url }, { timeoutMs: navigationBudget(timeoutMs) });
  if (result.errorText) throw new Error(`Navigation to ${url} failed: ${result.errorText}`);
  const settled = await waitForLoad(tabId, { waitUntil, timeoutMs: remainingOf(started, timeoutMs) });
  const idle = await settleLikeAPerson(tabId, settled, opts);
  return { url: await currentUrl(tabId), ...settled, ...idle };
}

export async function reload(tabId, opts = {}) {
  return withLeave(tabId, opts.leaveWithoutAsking === true, () => reloadOnce(tabId, opts));
}

async function reloadOnce(tabId, opts) {
  const { hard = false, waitUntil = 'load', timeoutMs = 30_000 } = opts;
  await resetPageState(tabId);
  const started = Date.now();
  await send(tabId, 'Page.reload', { ignoreCache: hard }, { timeoutMs: navigationBudget(timeoutMs) });
  const settled = await waitForLoad(tabId, { waitUntil, timeoutMs: remainingOf(started, timeoutMs) });
  const idle = await settleLikeAPerson(tabId, settled, opts);
  return { url: await currentUrl(tabId), hard, ...settled, ...idle };
}

export async function history(tabId, args = {}) {
  return withLeave(tabId, args.leaveWithoutAsking === true, () => historyOnce(tabId, args));
}

async function historyOnce(tabId, { delta = -1, ...opts } = {}) {
  const { currentIndex, entries } = await send(tabId, 'Page.getNavigationHistory');
  const target = currentIndex + delta;
  if (target < 0 || target >= entries.length) {
    throw new Error(`Cannot go ${delta > 0 ? 'forward' : 'back'} — no such history entry.`);
  }
  // Only discard refs and evidence once a destination is known to exist.
  await resetPageState(tabId);
  const started = Date.now();
  await send(tabId, 'Page.navigateToHistoryEntry', { entryId: entries[target].id }, { timeoutMs: navigationBudget(15_000) });
  const settled = await waitForLoad(tabId, { waitUntil: 'load', timeoutMs: remainingOf(started, 15_000) });
  const idle = await settleLikeAPerson(tabId, settled, opts);
  return { url: await currentUrl(tabId), movedTo: entries[target].url, ...idle };
}

/** (3.4) The longest one wait may take (a render, a queue position): 2 hours. */
export const MAX_WAIT_MS = 2 * 60 * 60_000;

/**
 * (3.4) How often a long wait looks: every 250 ms for the first 10 s, then every second, then (after
 * 5 minutes) every 2 s — a two-hour wait costs ~3 700 page reads, not 60 000. `pollMs` overrides.
 */
export function pollInterval(elapsedMs, pollMs = null) {
  if (Number(pollMs) > 0) return Math.max(50, Math.min(60_000, Number(pollMs)));
  if (elapsedMs < 10_000) return 250;
  if (elapsedMs < 5 * 60_000) return 1_000;
  return 2_000;
}

/**
 * (3.10) How much of a satisfied predicate's value a wait returns: 64 KB of JSON (it was 2,000 characters, and an
 * agent asked ChatGPT for compressed answers to fit — suggestions box, 2026-11-16). browser_console evaluate returns
 * a value whole; a job's status carries up to 256 KB.
 */
export const PREDICATE_VALUE_MAX = 64 * 1024;

/** A value for a result: JSON-able, at most `max` characters of JSON. */
export function boundedValue(value, max = 2_000) {
  if (value === undefined) return '(undefined)';
  let text;
  try { text = JSON.stringify(value); } catch { text = String(value); }
  if (text == null) return String(value);
  if (text.length <= max) return value;
  return { truncated: true, length: text.length, preview: text.slice(0, max) };
}

/** Throws when the call this wait belongs to was cancelled (its deadline, a per-agent Stop). */
function checkCancelled(tabId) {
  const signal = callSignalFor(tabId);
  if (signal?.aborted) {
    const why = signal.reason instanceof Error ? signal.reason.message : String(signal.reason ?? 'cancelled');
    throw new Error(`The wait was cancelled: ${why}.`);
  }
}

/** The states a ref can be waited for, and what each one checks in the page. */
const REF_STATES = new Set(['visible', 'hidden', 'enabled', 'disabled', 'gone', 'present', 'checked', 'unchecked']);

/**
 * (3.10) The composed tree, for `text:` and `selector:` waits: the document, every OPEN shadow root and every
 * same-origin frame, found again on each look. `document.body.innerText` and `querySelector` see none of the shadow
 * roots (field report, 2026-11-07: a scan score drawn in nested shadow roots; a text wait on the page body polled 445
 * times for ten minutes while the score was on screen). Runs in G9BrowserAgent's isolated world: the page sees nothing.
 * Closed shadow roots and cross-origin frames stay out of reach — browser_snapshot (the accessibility tree) sees them.
 */
const DEEP_SOURCE = `
  const g9Roots = () => {
    const roots = [document];
    for (let i = 0; i < roots.length && i < 500; i++) {
      let all;
      try { all = roots[i].querySelectorAll('*'); } catch { continue; }
      for (const el of all) {
        if (el.shadowRoot) roots.push(el.shadowRoot);
        if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
          try { const d = el.contentDocument; if (d && d.documentElement) roots.push(d); } catch { /* cross-origin */ }
        }
      }
    }
    return roots;
  };
  const g9Text = () => g9Roots().map((r) => r.nodeType === 9
    ? (r.body ? r.body.innerText : (r.documentElement ? r.documentElement.innerText : ''))
    : Array.from(r.children).map((e) => (e.tagName === 'STYLE' || e.tagName === 'SCRIPT') ? '' : (e.innerText ?? e.textContent ?? '')).join('\\n')).join('\\n');
  const g9Query = (sel) => { for (const r of g9Roots()) { if (r.querySelector(sel)) return true; } return false; };
`;

/** (3.10) The page expression a text/selector wait checks: true when present, in the composed tree. */
export function presenceExpression({ text, selector }) {
  const check = selector ? `g9Query(${JSON.stringify(selector)})` : `g9Text().includes(${JSON.stringify(text)})`;
  return `(() => { ${DEEP_SOURCE} try { return ${check}; } catch (e) { return { error: String(e && e.message || e) }; } })()`;
}

/**
 * (3.10) The page's activity while a wait runs: DOM mutations in the document AND in every open shadow root (a
 * MutationObserver on the document sees no shadow content), read and re-armed on each look, plus the network.
 * Kept on the isolated world's window, never the page's.
 */
const WATCH_SOURCE = `(() => {
  ${DEEP_SOURCE}
  const w = window.__g9Watch || (window.__g9Watch = { last: Date.now(), seen: new WeakSet(), observers: [] });
  for (const r of g9Roots()) {
    if (w.seen.has(r)) continue;
    w.seen.add(r);
    const o = new MutationObserver(() => { w.last = Date.now(); });
    try { o.observe(r.nodeType === 9 ? r.documentElement : r, { childList: true, subtree: true, attributes: true, characterData: true }); w.observers.push(o); } catch { /* gone */ }
  }
  return Date.now() - w.last;
})()`;

const UNWATCH_SOURCE = `(() => { const w = window.__g9Watch; if (!w) return false; for (const o of w.observers) o.disconnect(); delete window.__g9Watch; return true; })()`;

/** The default quiet time after which a DOM condition that is still false is reported as stalled. */
export const DEFAULT_STALL_MS = 30_000;

/**
 * (3.10) The network's part of "is anything happening": a signature that changes when a request starts or ends,
 * and how many are in flight. A buffer read (no page round trip).
 */
async function networkActivity(tabId) {
  try {
    const all = await network(tabId, { limit: 1 });
    const pending = await network(tabId, { status: 'pending', limit: 1000 });
    const newest = all.requests?.[0];
    return { signature: `${all.total}:${newest?.requestId ?? ''}:${newest?.status ?? ''}:${pending.returned}`, pending: pending.returned };
  } catch {
    return { signature: '', pending: 0 };
  }
}

/**
 * (3.10) Stall bookkeeping for one wait: the page is "quiet" while no DOM mutation (shadow roots included) and no
 * request starting or ending is seen; `stalled()` is true once it has been quiet for `stallMs` with the condition
 * still false. → also the telemetry a result carries ({ quietForMs, pendingRequests }).
 */
function stallTracker(tabId, stallMs) {
  let networkSig = null;
  let networkQuietSince = Date.now();
  let quietForMs = 0;
  let pendingRequests = 0;
  return {
    async look() {
      const [domQuiet, net] = await Promise.all([
        evaluate(tabId, WATCH_SOURCE).then((v) => (Number.isFinite(v) ? v : 0)).catch(() => 0),
        networkActivity(tabId),
      ]);
      if (net.signature !== networkSig) {
        networkSig = net.signature;
        networkQuietSince = Date.now();
      }
      pendingRequests = net.pending;
      // A request starting or ending is activity; one that stays open unchanged is not (a long-poll, or a record
      // whose end capture never saw — live: a cross-origin frame's request listed as pending forever).
      quietForMs = Math.min(domQuiet, Date.now() - networkQuietSince);
    },
    stalled: () => stallMs > 0 && quietForMs >= stallMs,
    telemetry: () => ({ quietForMs, pendingRequests }),
    stop: () => evaluate(tabId, UNWATCH_SOURCE).catch(() => false),
  };
}

function stalledError(what, { waitedMs, polls, quietForMs, lastValue, hint }) {
  const err = new Error(
    `Stalled: ${what} is still not true after ${Math.round(waitedMs / 1000)} s, and the page has been quiet for ` +
      `${Math.round(quietForMs / 1000)} s (no DOM change, shadow roots included, and no request starting or ending; ${polls} looks)` +
      (lastValue !== undefined ? `; the last value was ${JSON.stringify(boundedValue(lastValue, 200))}` : '') +
      `. A condition on a page that has stopped changing will not become true by waiting. ${hint} ` +
      'If you expect a server push that changes nothing until it arrives, wait again with stallMs:0.',
  );
  Object.assign(err, { errorCode: 'stalled', waitedMs, polls, quietForMs });
  return err;
}

/**
 * Wait for a condition. Exactly one of text/selector/ref-gone/idle should be
 * given; `idle` means "no network activity and no DOM mutations for a beat",
 * which is the closest thing to "the page finished doing whatever it was doing".
 *
 * (3.4) Two more, for long in-page work, polled HERE (server-side) so the agent makes one call and
 * reads one answer — the final value and the time it took — however long the wait:
 * - `predicate`: a JavaScript expression evaluated in the PAGE (its main world, like
 *   browser_console evaluate; a promise is awaited) until it is truthy.
 * - `ref` + `state`: an element from a snapshot reaching "visible" | "hidden" | "enabled" |
 *   "disabled" | "checked" | "unchecked" | "gone" (removed from the page) | "present".
 * `timeoutMs` up to MAX_WAIT_MS (2 h).
 */
export async function waitFor(tabId, args = {}) {
  const {
    text, selector, gone = false, idle = false, predicate = null, ref = null, state = null, pollMs = null, url = null,
    response = null, stallMs = null, anyOf = null, failText = null, quietMs = null, settled = null, navigated = false,
  } = args;
  const timeoutMs = Math.max(1, Math.min(MAX_WAIT_MS, Number(args.timeoutMs) || 15_000));
  // (3.10) DOM conditions stall by default; a predicate (it may read anything) only when asked.
  const stall = (dflt) => (stallMs == null ? dflt : Math.max(0, Number(stallMs) || 0));

  try {
    // (3.11) Several ways to end — anyOf, a failure text, "quiet for N ms", a settled region, a navigation: one loop.
    if (anyOf != null || failText != null || quietMs != null || (settled != null && settled !== false) || navigated === true) {
      return await waitAny(tabId, buildConditions(args), { timeoutMs, pollMs, url, stallMs });
    }
    if (idle) return await waitForIdle(tabId, timeoutMs);
    if (response != null && response !== '') return await waitForResponse(tabId, String(response), { timeoutMs, pollMs });
    if (predicate != null && predicate !== '') {
      // (3.11) A predicate naming selectors that match nothing cannot tell "not yet" from "never": the selectors that
      // STILL match nothing when it ends are named (on success too — "!querySelector('#spinner-typo')" is true at once).
      let r;
      try {
        r = await waitForPredicate(tabId, String(predicate), { timeoutMs, pollMs, stallMs: stall(0) });
      } catch (err) {
        const deadNow = await deadSelectors(tabId, String(predicate));
        if (deadNow.length && typeof err?.message === 'string') err.message += ` ${deadNow.map(deadSelectorWarning).join(' ')}`;
        throw err;
      }
      const dead = await deadSelectors(tabId, String(predicate));
      return dead.length ? { ...r, warnings: dead.map(deadSelectorWarning) } : r;
    }
    if (ref) return await waitForRefState(tabId, String(ref), { state: state ?? (gone ? 'gone' : 'visible'), timeoutMs, pollMs, url, stallMs: stall(DEFAULT_STALL_MS) });

    if (!text && !selector) {
      throw codedError('bad_argument', 'A wait needs a condition: text, selector, predicate, ref (+ state), response, idle:true, settled, ' +
        'navigated:true, quietMs, or anyOf:[…] (several, the first that matches ends it; fail:true marks a failure). Nothing was waited for.');
    }
    return await waitForPresence(tabId, { text, selector, gone, timeoutMs, pollMs, stallMs: stall(DEFAULT_STALL_MS) });
  } catch (err) {
    // (3.11) A wait that ran out says what the page shows NOW, so the agent decides without another call.
    if (err && (err.errorCode === 'stalled' || /^Timed out after/.test(String(err.message))) && !err.pageSummary) {
      err.pageSummary = true;
      const page = await pageSummary(tabId).catch(() => null);
      if (page) err.message = `${err.message} ${describePage(page)}`;
    }
    throw err;
  }
}

// ─── (3.11) anyOf: several conditions, the first that matches ends the wait ───────────────────────────────────────
//
// Field reports, 2026-11-17 (four of them, one asked for by the owner after watching an agent sit idle for minutes):
// a wait on ONE condition cannot end on the site's failure ("Image generation failed"), on a limit wall or on "nothing
// is changing any more", so it runs to its deadline — 400–900 s — while the answer has long been on screen. A wait now
// names every way the step can end; the first that matches ends it, and the result says which one and whether it was
// a failure. Everything is generic: no site is named here (overview.md: no app is named in this repository) — "a chat reply finished" is `settled`, a region
// whose text stopped changing while no busy indicator (aria-busy, a progress bar, a Stop/Cancel control) is visible.

/** The keys one anyOf entry may carry. */
export const CONDITION_KEYS = Object.freeze([
  'name', 'fail', 'text', 'selector', 'gone', 'predicate', 'ref', 'state', 'response', 'quiet', 'idle', 'settled', 'stableMs',
  'busy', 'navigated', 'requireChange', 'from',
]);

/** (3.11) Default time a settled region's text must stay unchanged (a streamed reply pauses between chunks). */
export const DEFAULT_STABLE_MS = 3_000;
/** (3.11) At most this many conditions in one wait. */
export const MAX_CONDITIONS = 12;

/** What kind of condition an entry is (exactly one). Pure. */
export function conditionKind(c) {
  const kinds = [];
  if (c.text != null && c.text !== '') kinds.push('text');
  if (c.selector != null && c.selector !== '' && c.settled == null) kinds.push('selector');
  if (c.predicate != null && c.predicate !== '') kinds.push('predicate');
  if (c.ref != null && c.ref !== '' && c.settled == null) kinds.push('ref');
  if (c.response != null && c.response !== '') kinds.push('response');
  if (c.quiet != null) kinds.push('quiet');
  if (c.idle === true) kinds.push('idle');
  if (c.settled != null && c.settled !== false) kinds.push('settled');
  if (c.navigated === true) kinds.push('navigated');
  return kinds;
}

/**
 * (3.11) The conditions of a wait, from its arguments: `anyOf` entries, else the single top-level condition; then the
 * failure texts (`failText`, a string or a list; "/re/flags" is a regex) and `quietMs`. Validated. Pure.
 */
export function buildConditions(args) {
  const list = [];
  if (args.anyOf != null) {
    if (!Array.isArray(args.anyOf) || !args.anyOf.length) throw codedError('bad_argument', 'anyOf must be a non-empty list of conditions. Nothing was waited for.');
    args.anyOf.forEach((c, i) => {
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw codedError('bad_argument', `anyOf[${i}] must be an object. Nothing was waited for.`);
      const unknown = Object.keys(c).filter((k) => !CONDITION_KEYS.includes(k));
      if (unknown.length) {
        throw codedError('bad_argument', `anyOf[${i}] has ${unknown.map((k) => JSON.stringify(k)).join(', ')}, which a condition does not take. ` +
          `A condition takes: ${CONDITION_KEYS.join(', ')}. Nothing was waited for.`);
      }
      list.push({ ...c });
    });
  } else {
    const single = {};
    for (const k of ['text', 'selector', 'gone', 'predicate', 'ref', 'state', 'response', 'idle', 'settled', 'stableMs', 'busy', 'navigated', 'requireChange', 'from']) {
      if (args[k] !== undefined && args[k] !== null) single[k] = args[k];
    }
    if (single.idle === false) delete single.idle;
    if (single.navigated === false) delete single.navigated;
    if (conditionKind(single).length) list.push(single);
  }
  const fails = args.failText == null ? [] : (Array.isArray(args.failText) ? args.failText : [args.failText]);
  for (const t of fails) {
    if (typeof t !== 'string' || !t) throw codedError('bad_argument', 'failText must be a text (or a list of texts; "/re/flags" for a regex). Nothing was waited for.');
    list.push({ text: t, fail: true, name: `failText ${JSON.stringify(t)}` });
  }
  if (args.quietMs != null) list.push({ quiet: args.quietMs, name: 'quiet' });
  if (!list.length) throw codedError('bad_argument', 'The wait has no condition. Nothing was waited for.');
  if (list.length > MAX_CONDITIONS) throw codedError('bad_argument', `At most ${MAX_CONDITIONS} conditions in one wait (got ${list.length}). Nothing was waited for.`);
  if (list.every((c) => c.fail === true)) throw codedError('bad_argument', 'Every condition means failure (fail:true, failText): add one that means success (text, selector, ref, settled, response…). Nothing was waited for.');
  return list.map((c, index) => {
    const kinds = conditionKind(c);
    if (kinds.length !== 1) {
      throw codedError('bad_argument', kinds.length
        ? `Condition ${index} mixes ${kinds.join(' + ')}: one kind per condition (put each in its own anyOf entry). Nothing was waited for.`
        : `Condition ${index} names no kind: text, selector, predicate, ref, response, quiet, idle, settled or navigated. Nothing was waited for.`);
    }
    const kind = kinds[0];
    const out = { index, kind, fail: c.fail === true, name: c.name != null ? String(c.name).slice(0, 80) : null };
    switch (kind) {
      case 'text': {
        const re = textRegex(c.text);
        out.text = String(c.text);
        if (re) { try { new RegExp(re[1], re[2]); out.regex = [re[1], re[2].replace(/[gy]/g, '')]; } catch (e) { throw codedError('bad_argument', `Condition ${index}: ${e.message}. Nothing was waited for.`); } }
        out.gone = c.gone === true;
        break;
      }
      case 'selector': out.selector = String(c.selector); out.gone = c.gone === true; break;
      case 'predicate': out.predicate = String(c.predicate); break;
      case 'ref':
        out.ref = String(c.ref);
        out.state = c.state ?? (c.gone === true ? 'gone' : 'visible');
        if (!REF_STATES.has(out.state)) throw codedError('bad_argument', `Condition ${index}: state must be one of ${[...REF_STATES].join(', ')}. Nothing was waited for.`);
        break;
      case 'response': {
        out.response = String(c.response);
        const re = responseRegex(out.response);
        try { out.match = re ? ((u) => new RegExp(re[1], re[2]).test(u)) : ((u) => u.includes(out.response)); out.match(''); } catch (e) {
          throw codedError('bad_argument', `Condition ${index}: response must be a URL part or a /regex/: ${e.message}. Nothing was waited for.`);
        }
        break;
      }
      case 'quiet': {
        const ms = Number(c.quiet === true ? 2_000 : c.quiet);
        if (!(ms >= 200 && ms <= 600_000)) throw codedError('bad_argument', `Condition ${index}: quiet is a time in ms, 200…600000. Nothing was waited for.`);
        out.quiet = ms;
        break;
      }
      case 'idle': out.quiet = 500; out.noPending = true; break;
      case 'settled': {
        // A selector or ref given beside settled:true names the region (it used to be dropped silently).
        let region = c.settled === true || c.settled === 'page' || c.settled === '' ? null : c.settled;
        if (region == null && c.selector) region = String(c.selector);
        if (region == null && c.ref) region = String(c.ref);
        if (region != null && typeof region !== 'string') throw codedError('bad_argument', `Condition ${index}: settled is true, "page", a CSS selector or a ref (eN). Nothing was waited for.`);
        if (region && /^(?:[a-z]+\d*_)?e\d+$/i.test(region)) out.regionRef = region; else out.region = region;
        const stable = c.stableMs == null ? DEFAULT_STABLE_MS : Number(c.stableMs);
        if (!(stable >= 300 && stable <= 600_000)) throw codedError('bad_argument', `Condition ${index}: stableMs is 300…600000. Nothing was waited for.`);
        out.stableMs = stable;
        out.busy = c.busy !== false;
        if (c.requireChange === false) out.requireChange = false;
        break;
      }
      case 'navigated': if (c.from) out.from = String(c.from); break;
      default: break;
    }
    return out;
  });
}

/**
 * (3.11) Is a condition's text a /regex/flags? The flag i alone, or a regex character in the body ("/rate limit/i",
 * "/fail(ed|ure)/"); a plain "/path/" or "/home/ims" stays a literal. → [, body, flags] or null. Pure.
 */
export function textRegex(text) {
  const m = /^\/(.+)\/([dgimsuyv]*)$/.exec(String(text));
  return m && (m[2] === 'i' || /[\\^$.*+?()[\]{}|]/.test(m[1])) ? m : null;
}

/** How a condition is named in a result and a message. Pure. */
export function conditionLabel(c) {
  if (c.name) return c.name;
  switch (c.kind) {
    case 'text': return `text ${JSON.stringify(c.text)}${c.gone ? ' gone' : ''}`;
    case 'selector': return `selector ${c.selector}${c.gone ? ' gone' : ''}`;
    case 'predicate': return 'predicate';
    case 'ref': return `${c.ref} ${c.state}`;
    case 'response': return `response ${JSON.stringify(c.response)}`;
    case 'quiet': return `quiet ${c.quiet} ms`;
    case 'idle': return 'idle';
    case 'settled': return `settled ${c.regionRef ?? c.region ?? 'page'}`;
    case 'navigated': return 'navigated';
    default: return c.kind;
  }
}

/**
 * (3.11) Busy indicators anywhere in the page (open shadow roots included): visible aria-busy="true", role=progressbar
 * or <progress>, and buttons whose name starts with Stop / Cancel (a reply being generated, an upload). Names, at most 6.
 */
const BUSY_SOURCE = `
  const g9Visible = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0; };
  const g9Name = (el) => String(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 50);
  const g9Busy = () => {
    const out = [];
    const STOP = /^(stop|cancel|abort)\\b|^(توقف|لغو)/i;
    for (const r of g9Roots()) {
      let els;
      try { els = r.querySelectorAll('[aria-busy="true"],[role="progressbar"],progress,button,[role="button"]'); } catch { continue; }
      for (const el of els) {
        if (out.length >= 6) return out;
        const tag = el.tagName;
        const role = el.getAttribute('role');
        if (tag === 'BUTTON' || role === 'button') {
          const n = g9Name(el);
          if (n && STOP.test(n) && g9Visible(el) && !el.disabled) out.push(n + ' (button)');
        } else if (g9Visible(el)) {
          out.push((g9Name(el) || tag.toLowerCase()) + (el.getAttribute('aria-busy') === 'true' ? ' (aria-busy)' : ' (progress)'));
        }
      }
    }
    return out;
  };
`;

/** (3.11) The text of a settle region: the whole composed page, the LAST element a selector matches, or a node. */
const REGION_SOURCE = `
  const g9RegionText = (sel) => {
    if (!sel) return g9Text();
    let last = null;
    for (const r of g9Roots()) { try { const all = r.querySelectorAll(sel); if (all.length) last = all[all.length - 1]; } catch (e) { return { error: String(e && e.message || e) }; } }
    return last ? (last.innerText ?? last.textContent ?? '') : null;
  };
  const g9Hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + s.length; };
  const g9Images = (sel) => {
    const out = [];
    const roots = sel ? [] : g9Roots();
    if (sel) { for (const r of g9Roots()) { try { const all = r.querySelectorAll(sel); if (all.length) roots[0] = all[all.length - 1]; } catch {} } }
    for (const r of roots) { if (!r) continue; for (const img of r.querySelectorAll('img')) { const src = img.currentSrc || img.src; if (src && img.naturalWidth > 1) out.push({ src: src.slice(0, 2048), alt: (img.alt || '').slice(0, 120), width: img.naturalWidth, height: img.naturalHeight }); } }
    return out;
  };
`;

/**
 * (3.11) One look at every DOM condition of a wait, in ONE isolated-world evaluation: texts, selectors, settled regions
 * (state kept on the isolated world's window, per wait id in a map — two waits on one tab never share it — so a
 * region's full text never crosses CDP while it streams), busy indicators and the URL. Exported for the unit suite.
 */
export function lookExpression(waitId, conditions, { busy = false } = {}) {
  const id = JSON.stringify(waitId);
  const probes = conditions.map((c) => {
    switch (c.kind) {
      case 'text': return c.regex
        ? `(() => { const re = new RegExp(${JSON.stringify(c.regex[0])}, ${JSON.stringify(c.regex[1])}); const t = text(); const m = re.exec(t); return m ? { hit: ${!c.gone}, at: m.index, len: m[0].length } : { hit: ${c.gone} }; })()`
        : `(() => { const t = text(); const at = t.indexOf(${JSON.stringify(c.text)}); return at >= 0 ? { hit: ${!c.gone}, at, len: ${c.text.length} } : { hit: ${c.gone} }; })()`;
      case 'selector': return `({ hit: g9Query(${JSON.stringify(c.selector)}) === ${!c.gone} })`;
      case 'settled': return `(() => {
          const t = g9RegionText(${JSON.stringify(c.region ?? null)});
          if (t && typeof t === 'object') return t;
          const now = Date.now();
          const h = t == null ? 'none' : g9Hash(t);
          const st = W.s[${c.index}] || (W.s[${c.index}] = { start: t, startImgs: g9Images(${JSON.stringify(c.region ?? null)}).map((i) => i.src), last: h, since: now, changed: false });
          if (h !== st.last) { st.last = h; st.since = now; }
          if (t !== st.start) st.changed = true;
          return { stableFor: now - st.since, changed: st.changed, length: t == null ? null : t.length, missing: t == null };
        })()`;
      default: return 'null';
    }
  });
  return `(() => { ${DEEP_SOURCE} ${BUSY_SOURCE} ${REGION_SOURCE}
    const all = window.__g9Waits || (window.__g9Waits = {});
    const W = all[${id}] || (all[${id}] = { s: {} });
    let cached = null; const text = () => (cached == null ? (cached = g9Text()) : cached);
    try {
      return { url: location.href, busy: ${busy ? 'g9Busy()' : '[]'}, r: [${probes.join(',')}] };
    } catch (e) { return { error: String(e && e.message || e) }; }
  })()`;
}

/** (3.11) What a settled region added since the wait began: the text after the common prefix, and new images. */
export function settledResultExpression(waitId, c) {
  return `(() => { ${DEEP_SOURCE} ${REGION_SOURCE}
    const W = window.__g9Waits && window.__g9Waits[${JSON.stringify(waitId)}]; const st = W ? W.s[${c.index}] : null;
    const t = g9RegionText(${JSON.stringify(c.region ?? null)}) || '';
    const start = st && typeof st.start === 'string' ? st.start : '';
    let i = 0; while (i < start.length && i < t.length && start.charCodeAt(i) === t.charCodeAt(i)) i++;
    const added = t.slice(i).trim();
    const seen = new Set(st ? st.startImgs : []);
    const images = g9Images(${JSON.stringify(c.region ?? null)}).filter((im) => !seen.has(im.src)).slice(0, 10);
    return { added: added.length > 8000 ? added.slice(0, 8000) : added, addedLength: added.length, truncated: added.length > 8000, images, changed: !!(st && st.changed) };
  })()`;
}

/** (3.11) An excerpt of the page text around a matched text (the failure line an agent reports). */
export function excerptExpression(at, len) {
  return `(() => { ${DEEP_SOURCE} const t = g9Text(); const a = Math.max(0, ${Number(at)} - 120); return t.slice(a, ${Number(at)} + ${Number(len)} + 120).replace(/\\s+/g, ' ').trim(); })()`;
}

/**
 * (3.11) A settled region given as a ref is read through ITS node (callInWorld resolves it in its own frame's world,
 * an out-of-process frame included): a hash and length a look, the whole text only at the start and the end.
 */
const NODE_TEXT_FN = `function (full) {
  if (!this.isConnected) return { missing: true };
  const t = this.innerText ?? this.textContent ?? '';
  let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  const out = { hash: (h >>> 0).toString(36) + ':' + t.length, length: t.length };
  if (full) out.text = t.length > 200000 ? t.slice(0, 200000) : t;
  return out;
}`;

/** What a region gained: the text after the common prefix of start and end. Pure. */
export function addedText(start, end) {
  const a = String(start ?? '');
  const b = String(end ?? '');
  let i = 0;
  while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return b.slice(i).trim();
}

/** (3.11) Page reads made while a wait reports (a summary, an excerpt, the cleanup) never eat the call's budget. */
const REPORT_READ_MS = 3_000;

let waitSeq = 0;

/**
 * (3.11) Wait until the first of several conditions matches. Each look reads every DOM condition in one evaluation,
 * the network buffer once for every response condition, each predicate (bounded to 5 s a look, skipped past the
 * deadline) and each ref; the stall tracker gives "quiet" its time. → { satisfied, outcome: "success"|"failure",
 * matched: { index, kind, name }, waitedMs, polls, quietForMs, pendingRequests, … per kind: value (predicate),
 * response, text/images/changed (settled), excerpt (text), url (navigated); warnings }
 * A failure condition ends the wait with satisfied:false and outcome "failure" — a result, not an error: the wait
 * worked, the page said no.
 */
async function waitAny(tabId, conditions, { timeoutMs, pollMs, url, stallMs }) {
  const waitId = `w${Date.now().toString(36)}${(++waitSeq).toString(36)}`;
  const started = Date.now();
  const deadline = started + timeoutMs;
  const nodes = new Map();
  for (const c of conditions) {
    if (c.kind === 'ref') nodes.set(c.index, await resolveRef(tabId, c.ref, url));
    if (c.kind === 'settled' && c.regionRef) {
      const node = await resolveRef(tabId, c.regionRef, url);
      nodes.set(c.index, node);
      const first = await callInWorld(tabId, node.backendNodeId, NODE_TEXT_FN, [true], node.sessionId ?? null).catch(() => ({ missing: true }));
      c.node = { start: first.missing ? null : first.text, startHash: first.hash ?? 'none', last: first.hash ?? 'none', since: Date.now() };
    }
  }
  // Stall: off when a condition may turn true without the page changing (a predicate on live data, a response, a
  // quiet/settled condition that IS about stopping), unless asked; else the DOM default.
  const passive = conditions.some((c) => ['predicate', 'response', 'quiet', 'idle', 'settled'].includes(c.kind));
  const stallAfter = stallMs == null ? (passive ? 0 : DEFAULT_STALL_MS) : Math.max(0, Number(stallMs) || 0);
  const needsTracker = stallAfter > 0 || conditions.some((c) => c.kind === 'quiet' || c.kind === 'idle');
  const tracker = stallTracker(tabId, stallAfter);
  const fromUrl = conditions.find((c) => c.kind === 'navigated' && c.from)?.from ?? null;
  let startUrl = fromUrl ?? url ?? (await currentUrl(tabId));
  const sinceResponse = started - RESPONSE_LOOKBACK_MS;
  const domConditions = conditions.filter((c) => c.kind === 'text' || c.kind === 'selector' || (c.kind === 'settled' && !c.regionRef));
  const wantBusy = conditions.some((c) => c.kind === 'settled' && c.busy);
  const look = lookExpression(waitId, conditions.map((c) => (domConditions.includes(c) ? c : { ...c, kind: 'none' })), { busy: wantBusy });
  const needDom = domConditions.length > 0 || wantBusy || conditions.some((c) => c.kind === 'navigated');
  let polls = 0;
  let lastBusy = [];
  const lastValues = {};
  // The selectors a predicate names that match nothing — read when the wait ends, so "wait until #result appears"
  // (nothing yet at the start, there at the end) is never flagged; "!querySelector('#spinner-typo')" is.
  const warningsNow = async () => {
    const out = [];
    for (const c of conditions) if (c.kind === 'predicate') out.push(...(await deadSelectors(tabId, c.predicate)).map(deadSelectorWarning));
    return out;
  };
  const finish = async (c, extra = {}) => {
    const out = {
      satisfied: !c.fail, outcome: c.fail ? 'failure' : 'success', matched: { index: c.index, kind: c.kind, name: conditionLabel(c) },
      waitedMs: Date.now() - started, polls, ...(needsTracker ? tracker.telemetry() : {}), ...extra,
    };
    if (c.kind === 'predicate') {
      const w = await warningsNow();
      if (w.length) out.warnings = w;
    }
    if (c.fail) out.page = await pageSummary(tabId).catch(() => null);
    return out;
  };
  const settledReady = (c, v, busyNow) => v && !v.missing && (v.changed || c.requireChange === false) && v.stableFor >= c.stableMs && (!c.busy || !busyNow.length);
  try {
    while (Date.now() < deadline) {
      checkCancelled(tabId);
      polls += 1;
      // 1. DOM conditions, busy indicators and the URL: one evaluation.
      let dom = null;
      if (needDom) {
        try { dom = await evaluate(tabId, look); } catch { dom = null; /* between documents */ }
        if (dom && dom.error) throw codedError('bad_argument', `A condition cannot be checked: ${dom.error}. Nothing more was waited for.`);
      }
      if (dom) lastBusy = dom.busy ?? [];
      if (!startUrl && dom?.url) startUrl = dom.url;
      for (const c of conditions) {
        let hit = null;
        if (dom && (c.kind === 'text' || c.kind === 'selector')) {
          const r = dom.r?.[c.index];
          if (r && r.error) throw codedError('bad_argument', `The ${c.kind} of condition ${c.index} cannot be checked: ${r.error}. Nothing more was waited for.`);
          if (r?.hit) {
            const extra = {};
            if (c.kind === 'text' && !c.gone && Number.isFinite(r.at)) extra.excerpt = await evaluate(tabId, excerptExpression(r.at, r.len), { timeoutMs: REPORT_READ_MS }).catch(() => undefined);
            hit = extra;
          }
        } else if (dom && c.kind === 'settled' && !c.regionRef) {
          const r = dom.r?.[c.index];
          if (r && r.error) throw codedError('bad_argument', `The settled region of condition ${c.index} cannot be read: ${r.error}. Nothing more was waited for.`);
          lastValues[c.index] = r;
          if (settledReady(c, r, lastBusy)) {
            const s = await evaluate(tabId, settledResultExpression(waitId, c), { timeoutMs: REPORT_READ_MS }).catch(() => null);
            hit = { text: s?.added ?? '', textLength: s?.addedLength ?? 0, ...(s?.truncated ? { textTruncated: true } : {}), images: s?.images ?? [], changed: !!r.changed };
          }
        } else if (c.kind === 'settled' && c.regionRef) {
          const node = nodes.get(c.index);
          const r = await callInWorld(tabId, node.backendNodeId, NODE_TEXT_FN, [false], node.sessionId ?? null).catch(() => ({ missing: true }));
          const now = Date.now();
          if (!r.missing) {
            if (r.hash !== c.node.last) { c.node.last = r.hash; c.node.since = now; }
          }
          const v = { missing: !!r.missing, changed: c.node.last !== c.node.startHash, stableFor: now - c.node.since };
          lastValues[c.index] = v;
          if (settledReady(c, v, lastBusy)) {
            const end = await callInWorld(tabId, node.backendNodeId, NODE_TEXT_FN, [true], node.sessionId ?? null).catch(() => null);
            const added = addedText(c.node.start ?? '', end?.text ?? '');
            hit = { text: added.slice(0, 8000), textLength: added.length, ...(added.length > 8000 ? { textTruncated: true } : {}), images: [], changed: v.changed };
          }
        } else if (c.kind === 'navigated' && dom?.url && startUrl && dom.url !== startUrl) {
          hit = { url: dom.url, from: startUrl };
        }
        if (hit) return await finish(c, hit);
      }
      // 2. Responses, one buffer read.
      if (conditions.some((c) => c.kind === 'response')) {
        const requests = await requestsSince(tabId, sinceResponse).catch(() => []);
        for (const c of conditions) {
          if (c.kind !== 'response') continue;
          const r = requests.find((q) => c.match(q.url ?? ''));
          if (r) return await finish(c, { response: r });
        }
      }
      // 3. Predicates and refs — never started past the deadline.
      for (const c of conditions) {
        if (Date.now() >= deadline) break;
        if (c.kind === 'predicate') {
          try {
            const v = await evaluateInPage(tabId, c.predicate, { timeoutMs: Math.max(500, Math.min(5_000, deadline - Date.now())) });
            lastValues[c.index] = v;
            if (v) return await finish(c, { value: boundedValue(v, PREDICATE_VALUE_MAX) });
          } catch (err) {
            if (/halted by the user/i.test(String(err?.message))) throw err;
            lastValues[c.index] = { error: String(err?.message ?? err).slice(0, 200) };
          }
        } else if (c.kind === 'ref') {
          const facts = await refFacts(tabId, nodes.get(c.index));
          lastValues[c.index] = facts;
          if (refStateOk(c.state, facts)) return await finish(c, { ref: c.ref, state: c.state });
        }
      }
      // 4. Quiet / idle, and the stall.
      if (needsTracker) {
        await tracker.look();
        const t = tracker.telemetry();
        for (const c of conditions) {
          if ((c.kind === 'quiet' || c.kind === 'idle') && t.quietForMs >= c.quiet && (!c.noPending || t.pendingRequests === 0)) return await finish(c);
        }
        if (tracker.stalled()) {
          const w = await warningsNow();
          throw stalledError(`any of ${conditions.length} conditions (${conditions.map(conditionLabel).join('; ')})`, {
            waitedMs: Date.now() - started, polls, ...t,
            hint: (w.length ? `${w.join(' ')} ` : '') + 'Take a browser_snapshot to see what the page shows instead, and add the outcome you see as a condition (fail:true for a failure).',
          });
        }
      }
      await sleep(Math.min(pollInterval(Date.now() - started, pollMs), Math.max(1, deadline - Date.now())));
    }
  } finally {
    if (needsTracker) await tracker.stop();
    if (needDom) await evaluate(tabId, `(() => { if (window.__g9Waits) delete window.__g9Waits[${JSON.stringify(waitId)}]; return true; })()`, { timeoutMs: REPORT_READ_MS }).catch(() => false);
  }
  const last = conditions.map((c) => {
    const v = lastValues[c.index];
    if (c.kind === 'settled' && v) {
      return `${conditionLabel(c)}: ${v.missing ? 'region not found' : v.changed ? `changed, stable for ${Math.round((v.stableFor ?? 0) / 1000)} s`
        : 'never changed since the wait began (a reply already complete before it? requireChange:false accepts a region that holds still)'}`;
    }
    if (c.kind === 'predicate' && v !== undefined) return `predicate: last ${JSON.stringify(boundedValue(v, 120))}`;
    return null;
  }).filter(Boolean);
  const w = await warningsNow();
  const err = new Error(
    `Timed out after ${timeoutMs}ms waiting for any of: ${conditions.map(conditionLabel).join('; ')} (${polls} looks)` +
      (last.length ? `; ${last.join('; ')}` : '') +
      (wantBusy && lastBusy.length ? `; busy indicators still visible: ${lastBusy.join(', ')} — if they have nothing to do with this step, wait with busy:false` : '') + '.' +
      (w.length ? ` ${w.join(' ')}` : ''),
  );
  Object.assign(err, { waitedMs: Date.now() - started, polls });
  throw err;
}

// ─── (3.11) selectors a predicate names, and what the page shows when a wait gives up ─────────────────────────────

/**
 * The CSS selectors a predicate passes as string literals to querySelector(All), closest or matches. Pure.
 * "document.querySelector('[data-testid=stop-button]')" → ["[data-testid=stop-button]"]
 */
export function selectorsIn(expression) {
  const out = [];
  // \x60 is the backtick, spelled out so setup/selftest.mjs's template-literal scan is not misled.
  const re = /\b(?:querySelector(?:All)?|closest|matches)\s*\(\s*(['"\x60])((?:\\.|(?!\1)[^\\])*)\1\s*\)/g;
  let m;
  while ((m = re.exec(String(expression))) && out.length < 10) {
    if (m[1] === '\x60' && m[2].includes('${')) continue;
    const sel = m[2].replace(/\\(['"\x60\\])/g, '$1');
    if (sel && !out.includes(sel)) out.push(sel);
  }
  return out;
}

/** The selectors of a predicate that match nothing in the page now (composed tree). Never throws. */
async function deadSelectors(tabId, expression) {
  const sels = selectorsIn(expression);
  if (!sels.length) return [];
  try {
    const r = await evaluate(tabId, `(() => { ${DEEP_SOURCE} return ${JSON.stringify(sels)}.filter((s) => { try { return !g9Query(s); } catch { return false; } }); })()`);
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

export function deadSelectorWarning(sel) {
  return `The selector ${JSON.stringify(sel)} in the predicate matches nothing on the page now: a guessed selector makes "not yet" and "never" look the same — check it with browser_inspect what:"find" or a snapshot.`;
}

/**
 * (3.11) What the page shows now, for a wait that gave up or ended on a failure: URL, title, busy indicators, visible
 * alerts/status lines (role=alert|status, aria-live), and the last 300 characters of its text. Isolated world.
 */
async function pageSummary(tabId) {
  return evaluate(tabId, `(() => { ${DEEP_SOURCE} ${BUSY_SOURCE}
    const alerts = [];
    for (const r of g9Roots()) {
      let els; try { els = r.querySelectorAll('[role="alert"],[role="status"],[aria-live="assertive"],[aria-live="polite"]'); } catch { continue; }
      for (const el of els) { if (alerts.length >= 3) break; const t = (el.innerText || '').replace(/\\s+/g, ' ').trim(); if (t && g9Visible(el)) alerts.push(t.slice(0, 160)); }
    }
    const tail = g9Text().replace(/\\s+/g, ' ').trim();
    return { url: location.href, title: document.title.slice(0, 120), busy: g9Busy(), alerts, lastText: tail.length > 300 ? '…' + tail.slice(-300) : tail };
  })()`, { timeoutMs: REPORT_READ_MS });
}

/** One line for a message. Pure. */
export function describePage(p) {
  if (!p || typeof p !== 'object') return '';
  return `The page now: ${JSON.stringify(p.title ?? '')} at ${p.url ?? '?'}` +
    (p.busy?.length ? `; busy: ${p.busy.join(', ')}` : '; nothing looks busy') +
    (p.alerts?.length ? `; alerts: ${p.alerts.map((a) => JSON.stringify(a)).join(', ')}` : '') +
    (p.lastText ? `; its text ends ${JSON.stringify(p.lastText)}` : '') + '.' +
    // (3.11) The next wait, spelled out: what the page shows is a condition the agent did not name.
    (p.alerts?.length ? ` If that alert means the step failed, wait with failText:${JSON.stringify(p.alerts[0].slice(0, 60))}.` : '') +
    (p.busy?.length ? ' Something is still busy: settled:"page" ends when it stops and the text holds still.' : '');
}

/** (3.11) An element's facts for a ref condition (isolated world). Never throws except on Stop. */
async function refFacts(tabId, node) {
  try {
    return await callInWorld(tabId, node.backendNodeId, `function () {
        if (!this.isConnected) return { connected: false };
        const r = this.getBoundingClientRect();
        const s = getComputedStyle(this);
        const visible = r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
        const disabled = !!this.disabled || this.getAttribute('aria-disabled') === 'true' || !!this.closest('fieldset[disabled]');
        const checked = this.checked === true || this.getAttribute('aria-checked') === 'true';
        return { connected: true, visible, disabled, checked };
      }`, [], node.sessionId ?? null);
  } catch (err) {
    if (/halted by the user/i.test(String(err?.message))) throw err;
    return { connected: false };
  }
}

/** Does an element's facts meet a ref state? Pure. */
export function refStateOk(state, facts) {
  return state === 'gone' ? !facts?.connected
    : state === 'present' ? !!facts?.connected
      : !!facts?.connected && (
        state === 'visible' ? facts.visible
          : state === 'hidden' ? !facts.visible
            : state === 'enabled' ? !facts.disabled
              : state === 'disabled' ? facts.disabled
                : state === 'checked' ? facts.checked
                  : !facts.checked);
}

/**
 * (3.10) text / selector, in the composed tree (DEEP_SOURCE), with stall detection: a DOM condition on a page whose
 * DOM has not changed (shadow roots included) and whose network is quiet for `stallMs` cannot become true by
 * waiting, so the wait ends there with code "stalled" instead of at the deadline.
 * → { satisfied, waitedMs, polls, quietForMs, pendingRequests }
 */
async function waitForPresence(tabId, { text, selector, gone, timeoutMs, pollMs, stallMs }) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const tracker = stallTracker(tabId, stallMs);
  const expr = presenceExpression({ text, selector });
  const what = `${selector ? `selector ${selector}` : `text "${text}"`} to ${gone ? 'disappear' : 'appear'}`;
  let polls = 0;
  try {
    while (Date.now() < deadline) {
      checkCancelled(tabId);
      polls += 1;
      let present = null;
      try {
        present = await evaluate(tabId, expr);
      } catch {
        // Mid-navigation the context is destroyed; retry.
      }
      if (present && typeof present === 'object' && present.error) {
        throw codedError('bad_argument', `The ${selector ? 'selector' : 'text'} cannot be checked: ${present.error}. Nothing was waited for.`);
      }
      if (present === !gone) {
        return { satisfied: true, waitedMs: Date.now() - started, polls, ...tracker.telemetry() };
      }
      await tracker.look();
      if (tracker.stalled()) {
        throw stalledError(`${what}`, {
          waitedMs: Date.now() - started, polls, ...tracker.telemetry(),
          hint: 'Look with browser_snapshot (it reads the accessibility tree: closed shadow roots and cross-origin frames included), then wait on a ref from it, or on response:"<url part>" for the request the page waits on.',
        });
      }
      await sleep(Math.min(timeoutMs > 60_000 ? pollInterval(Date.now() - started, pollMs) : 120, Math.max(1, deadline - Date.now())));
    }
  } finally {
    await tracker.stop();
  }
  const err = new Error(
    `Timed out after ${timeoutMs}ms waiting for ${what} (${polls} looks, open shadow roots and same-origin frames included). ` +
      'Take a browser_snapshot to see the current state.',
  );
  Object.assign(err, { waitedMs: Date.now() - started, polls });
  throw err;
}

/**
 * (3.10) Is a `response:` pattern a /regex/flags? Only with valid flags AND a regex character in its body: a URL path
 * looks the same — "/api/missing" (flags "missing") and "/api/v1/" are URL parts, "/chat\/.+\/stream/" is a regex.
 * → [, body, flags] or null. Pure.
 */
export function responseRegex(pattern) {
  const m = /^\/(.+)\/([dgimsuyv]*)$/.exec(String(pattern));
  return m && /[\\^$.*+?()[\]{}|]/.test(m[1]) ? m : null;
}

/**
 * (3.10) How far before the wait a request may have started and still count: a wait runs after the call that caused
 * the request (a click), because calls on one tab run one at a time — "only requests after the wait" missed it (live).
 */
export const RESPONSE_LOOKBACK_MS = 10_000;

/**
 * (3.10) Wait for a network response whose URL contains `pattern` (or matches it, as /regex/flags), started at most
 * RESPONSE_LOOKBACK_MS before the wait: the request the page itself waits on, often the fastest correct "done" signal.
 * → { satisfied, response: { url, status, requestId, method, startedMs }, waitedMs, polls }
 */
async function waitForResponse(tabId, pattern, { timeoutMs, pollMs }) {
  const re = responseRegex(pattern);
  let matcher;
  try {
    matcher = re ? ((u) => new RegExp(re[1], re[2]).test(u)) : ((u) => u.includes(pattern));
    matcher('');
  } catch (err) {
    throw codedError('bad_argument', `response must be a URL part or a /regex/: ${err.message}. Nothing was waited for.`);
  }
  const started = Date.now();
  const deadline = started + timeoutMs;
  const since = started - RESPONSE_LOOKBACK_MS;
  let polls = 0;
  while (Date.now() < deadline) {
    checkCancelled(tabId);
    polls += 1;
    const requests = await requestsSince(tabId, since).catch(() => []);
    const hit = requests.find((r) => matcher(r.url ?? ''));
    if (hit) {
      return { satisfied: true, response: hit, waitedMs: Date.now() - started, polls };
    }
    await sleep(Math.min(pollMs > 0 ? pollInterval(0, pollMs) : 200, Math.max(1, deadline - Date.now())));
  }
  const err = new Error(
    `Timed out after ${timeoutMs}ms waiting for a response whose URL ${re ? 'matches' : 'contains'} ${JSON.stringify(pattern)} ` +
      `(${polls} looks; requests that started up to ${RESPONSE_LOOKBACK_MS / 1000} s before the wait count). browser_network action:"list" shows what the page requested.`,
  );
  Object.assign(err, { waitedMs: Date.now() - started, polls });
  throw err;
}

/**
 * (3.4) Poll a page expression until it is truthy. Each look is bounded (at most 30 s, never past the
 * deadline); a look that throws (the page between two documents, the app not booted yet) is retried,
 * and the last error is reported if the deadline passes. → { satisfied, value, waitedMs, polls }
 */
async function waitForPredicate(tabId, expression, { timeoutMs, pollMs, stallMs = 0 }) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const tracker = stallTracker(tabId, stallMs);
  let polls = 0;
  let lastValue;
  let lastError = null;
  let previous;
  try {
    while (Date.now() < deadline) {
      checkCancelled(tabId);
      polls += 1;
      try {
        lastValue = await evaluateInPage(tabId, expression, {
          timeoutMs: Math.max(1_000, Math.min(30_000, deadline - Date.now())),
        });
        lastError = null;
        if (lastValue) {
          return { satisfied: true, value: boundedValue(lastValue, PREDICATE_VALUE_MAX), waitedMs: Date.now() - started, polls, ...tracker.telemetry() };
        }
      } catch (err) {
        if (/halted by the user/i.test(String(err?.message))) throw err;
        lastError = String(err?.message ?? err).slice(0, 300);
      }
      if (stallMs > 0) {
        // (3.10) Stalled only when the value stayed the same, as well as the page.
        const same = polls > 1 && JSON.stringify(lastValue) === JSON.stringify(previous);
        previous = lastValue;
        await tracker.look();
        if (same && tracker.stalled()) {
          throw stalledError('the predicate', {
            waitedMs: Date.now() - started, polls, ...tracker.telemetry(), lastValue,
            hint: 'A predicate is plain JavaScript in the page: document.body.innerText and querySelector do not see shadow roots — text:/selector: waits and browser_snapshot refs do.',
          });
        }
      }
      await sleep(Math.min(pollInterval(Date.now() - started, pollMs), Math.max(1, deadline - Date.now())));
    }
  } finally {
    if (stallMs > 0) await tracker.stop();
  }
  const err = new Error(
    `Timed out after ${timeoutMs}ms waiting for the predicate to become truthy (${polls} looks). ` +
      (lastError ? `The last look threw: ${lastError}` : `The last value was ${JSON.stringify(boundedValue(lastValue, 300))}.`) +
      ' A predicate does not see inside shadow roots (document.body.innerText, querySelector); text:/selector: waits and browser_snapshot do.' +
      ' Take a browser_snapshot to see the current state.',
  );
  err.waitedMs = Date.now() - started;
  throw err;
}

/**
 * (3.4) Poll an element (a ref) until it reaches `state`. "gone" is satisfied when the element is no
 * longer in the page (or the page left); every other state needs the element present. The check runs
 * in G9BrowserAgent's isolated world. → { satisfied, state, waitedMs, polls }
 */
async function waitForRefState(tabId, ref, { state, timeoutMs, pollMs, url, stallMs = 0 }) {
  if (!REF_STATES.has(state)) {
    throw new Error(`state must be one of ${[...REF_STATES].join(', ')} (got ${JSON.stringify(state)}).`);
  }
  const node = await resolveRef(tabId, ref, url);
  const started = Date.now();
  const deadline = started + timeoutMs;
  const tracker = stallTracker(tabId, stallMs);
  let polls = 0;
  let last = null;
  try {
    return await refLoop();
  } finally {
    if (stallMs > 0) await tracker.stop();
  }
  async function refLoop() {
  while (Date.now() < deadline) {
    checkCancelled(tabId);
    polls += 1;
    const facts = await refFacts(tabId, node);
    last = facts;
    if (refStateOk(state, facts)) return { satisfied: true, ref, state, waitedMs: Date.now() - started, polls, ...tracker.telemetry() };
    if (stallMs > 0) {
      await tracker.look();
      if (tracker.stalled()) {
        throw stalledError(`${ref} to be ${state}`, {
          waitedMs: Date.now() - started, polls, ...tracker.telemetry(), lastValue: last,
          hint: 'Take a browser_snapshot to see what the page shows instead.',
        });
      }
    }
    await sleep(Math.min(pollInterval(Date.now() - started, pollMs), Math.max(1, deadline - Date.now())));
  }
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${ref} to be ${state} (${polls} looks; last seen: ${JSON.stringify(last)}). ` +
      'Take a browser_snapshot to see the current state.',
  );
  }
}

/** Load-state wait with a hard deadline. */
async function waitForLoad(tabId, { waitUntil, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  const wanted = waitUntil === 'domcontentloaded' ? ['interactive', 'complete'] : ['complete'];

  while (Date.now() < deadline) {
    try {
      const state = await evaluate(tabId, 'document.readyState');
      if (wanted.includes(state)) {
        if (waitUntil === 'idle') {
          await waitForIdle(tabId, Math.max(1000, deadline - Date.now()));
        }
        return { readyState: state, timedOut: false };
      }
    } catch {
      /* context swapping during navigation */
    }
    await sleep(100);
  }
  return { readyState: 'unknown', timedOut: true };
}

/** No network requests in flight and no DOM mutations for 500ms. */
async function waitForIdle(tabId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  await evaluate(
    tabId,
    `(() => {
       if (window.__g9Idle) { window.__g9Idle.last = Date.now(); return; }
       const state = { mutations: 0, last: Date.now() };
       state.observer = new MutationObserver(() => { state.mutations++; state.last = Date.now(); });
       state.observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
       window.__g9Idle = state;
     })()`,
  ).catch(() => {});

  while (Date.now() < deadline) {
    const [quietFor, pending] = await Promise.all([
      evaluate(
        tabId,
        `(() => { const s = window.__g9Idle; return s ? Date.now() - s.last : 9999; })()`,
      ).catch(() => 0),
      // `total` is the size of the complete capture buffer. `returned` is the
      // number left after the pending filter. Using total here meant that one
      // old, completed request could make every later idle wait time out.
      network(tabId, { status: 'pending', limit: 0 }).then((r) => r.returned).catch(() => 0),
    ]);

    if (quietFor >= 500 && pending === 0) {
      await stopIdleWatch(tabId);
      return { satisfied: true, idle: true, quietForMs: quietFor, pendingRequests: 0 };
    }
    await sleep(100);
  }
  await stopIdleWatch(tabId);
  return { satisfied: false, idle: false, timedOut: true };
}

/**
 * Take the idle observer back off the page.
 *
 * It used to be left running for the life of the document — a MutationObserver
 * on documentElement with subtree, attributes and characterData, firing for
 * every change the page makes forever after. On a page that renders constantly
 * that is real overhead, and it lands on the two tools least able to afford it:
 * `diagnose.performance` measures the page WITH our observer in it, and
 * `diagnose.memory` reports node and listener growth as a leak signal, so the
 * tool was contributing to the very number it was asked to interpret.
 */
function stopIdleWatch(tabId) {
  return evaluate(
    tabId,
    `(() => {
       const s = window.__g9Idle;
       if (!s) return false;
       s.observer && s.observer.disconnect();
       delete window.__g9Idle;
       return true;
     })()`,
  ).catch(() => false);
}

async function currentUrl(tabId) {
  return evaluate(tabId, 'location.href').catch(() => null);
}
