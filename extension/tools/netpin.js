/**
 * Pinning the network: record once, replay the same backend every time.
 *
 * ## Why this exists
 *
 * When a run goes red, the first question is always "is this the UI or the
 * backend?" — and answering it usually costs somebody an afternoon. Pinning
 * removes the question. The flow is recorded once against a real server; from
 * then on the recorded responses are served from a HAR, so **any** difference
 * in the result is the client's doing. Nothing else about the run changes.
 *
 * The second reason is determinism. A retried test that hits a live API sees
 * different data each time, so a retry is not a repeat. Pinned, every retry
 * sees byte-identical responses, which is what makes "it failed twice" mean
 * something.
 *
 * ## The two lanes, and why both are kept
 *
 * | Lane | Backend | Answers |
 * |---|---|---|
 * | live | the real server | does the whole system still work |
 * | pinned | a recorded HAR | did the client change |
 *
 * A pinned run that goes red while the live run is green is a client
 * regression. A live run that goes red while the pinned run is green is the
 * backend or the data. That single fact is worth most of what this file costs.
 *
 * ## Deliberate limits
 *
 * - **Matching is by method + URL**, first unconsumed entry wins. (3.13) The
 *   exact query (keys AND values) is tried first, then the query keys alone, so
 *   `?page=1` and `?page=2` each get their own response and a cache-buster still
 *   matches; `matchQuery: true` = exact only, `false` = keys only (the old rule).
 *   Request bodies are not matched on: two POSTs to the same endpoint with
 *   different payloads are served in the order they were recorded. Matching on
 *   body would need a normaliser per API and is the kind of cleverness that
 *   fails silently.
 * - **Unmatched requests pass through by default.** `strict: true` fails them
 *   instead, which is the honest setting for a test that claims to be hermetic —
 *   but it is opt-in, because a page that loads one un-recorded font should not
 *   look like a product bug.
 * - (3.13) The served index lives in MEMORY (session storage keeps only the
 *   counters): a whole-page HAR is tens of megabytes. It is per tab and dies with
 *   the tab or the browser; in the person's browser a restart of the extension's
 *   worker loses it — the pin then says so (`lost`), and a strict pin fails
 *   everything rather than going live. Binary bodies (`content.encoding:
 *   "base64"`) are served as recorded, any size the HAR holds.
 * - (3.13) Child sessions (cross-origin frames, workers, the context's service
 *   workers on Engine 2) are pinned too (netcontrol.js); before, they went live.
 */

import { platform } from '../lib/platform.js';
import { send, ensureDomain, sendOnLiveSession } from '../lib/cdp.js';
import * as netrules from './netrules.js';
import * as netcontrol from './netcontrol.js';
import * as netrecord from './netrecord.js';
import { har as captureHar } from './observe.js';

const session = () => platform.storage.session;

const KEY = (tabId) => `netpin:${tabId}`;

/**
 * One tab's pin state changes one step at a time (storage only — never a CDP
 * call inside, so a slow browser cannot hold a paused request behind it).
 *
 * Paused requests arrive in parallel. Unserialised, two requests for the same
 * operation both took the FIRST recorded response (each shifted its own copy
 * of the queue) and the counters lost hits; and a request handled across an
 * `unpin` wrote the pin back, so `pin_status` said pinned after unpin.
 */
const chains = new Map();
function exclusive(tabId, fn) {
  const run = (chains.get(tabId) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  chains.set(tabId, tail);
  tail.then(() => {
    if (chains.get(tabId) === tail) chains.delete(tabId);
  });
  return run;
}

/** (3.13) tabId → the served index { at, entries, exact, keys, matchQuery }. Memory only — see the header. */
const indexes = new Map();

/** A pinned HAR beyond this many entries is refused (the recording's own ceiling). */
const MAX_ENTRIES = netrecord.LIMITS.maxEntries.max;
/** A HAR exported inline (no savePath) carries at most this many body bytes: the result must fit the transport. */
const INLINE_BODY_BYTES = 24 * 1024 * 1024;
/** With savePath, the person's browser still sends the HAR over its 64 MiB WebSocket frame to the daemon. */
const EXTENSION_SAVE_BYTES = 44 * 1024 * 1024;

/**
 * Record the current tab's traffic as a HAR.
 *
 * (3.13) From the tab's recording (record_start … record_stop, netrecord.js) when it has one: every body,
 * documents and binaries included. Without one, the network buffer as before (`browser_network
 * format:"har"`: no documents, no binaries, 8 MB) — and the result says how to get the whole page.
 * `savePath` (written by the daemon on the browser's machine) lifts the inline body budget.
 */
export async function record(tabId, { filter, savePath } = {}) {
  if (netrecord.has(tabId)) {
    const budget = savePath ? (platform.name === 'extension' ? EXTENSION_SAVE_BYTES : null) : INLINE_BODY_BYTES;
    const out = await netrecord.toHar(tabId, { filter: filter ?? null, budget });
    const entries = out.har.log.entries;
    return {
      recorded: entries.length,
      source: 'recording',
      ...out.summary,
      har: out.har,
      ...(out.bodiesOmitted
        ? {
            bodiesOmitted: out.bodiesOmitted,
            bodiesNote: savePath
              ? `${out.bodiesOmitted} body(ies) did not fit what the person's browser can send to the daemon in one message; record on a launched engine for a larger page.`
              : `${out.bodiesOmitted} body(ies) were left out to keep this result deliverable (${INLINE_BODY_BYTES / 1048576} MB inline). Pass savePath to write the whole HAR on the browser's machine, or pin with no har to serve this tab's recording directly.`,
          }
        : {}),
    };
  }
  const har = await captureHar(tabId, { filter, includeBody: true });
  const entries = har?.log?.entries ?? [];
  return {
    recorded: entries.length,
    source: 'buffer',
    note: 'From the network buffer: no documents, no binary bodies, bodies cut at 512 KB. For a page you can replay whole, record_start, load it, record_stop, then record_har or pin.',
    truncated: entries.length > 600,
    har: entries.length > 600 ? { ...har, log: { ...har.log, entries: entries.slice(0, 600) } } : har,
  };
}

/** Origin + path, and the query as sorted keys (keys) or sorted key=value pairs (exact). */
function urlParts(url) {
  try {
    const parsed = new URL(url);
    const pairs = [...parsed.searchParams].map(([k, v]) => `${k}=${v}`).sort();
    const keys = [...new Set([...parsed.searchParams.keys()])].sort();
    return { base: `${parsed.origin}${parsed.pathname}`, exact: pairs.length ? `?${pairs.join('&')}` : '', keys: keys.length ? `?${keys.join('&')}` : '' };
  } catch {
    return { base: String(url ?? ''), exact: '', keys: '' }; // a relative or opaque URL matches on its literal text
  }
}

function keysFor(method, url) {
  const m = (method ?? 'GET').toUpperCase();
  const p = urlParts(url);
  return { exact: `${m} ${p.base}${p.exact}`, keys: `${m} ${p.base}${p.keys}` };
}

const DROP_HEADERS = /^(content-encoding|content-length|transfer-encoding)$/i;

function indexHar(har, matchQuery) {
  const entries = [];
  const exact = {};
  const keys = {};
  for (const entry of har?.log?.entries ?? []) {
    const url = entry.request?.url;
    if (!url || /^data:/i.test(url)) continue;
    const content = entry.response?.content ?? {};
    const hasText = typeof content.text === 'string';
    let status = Number(entry.response?.status) || 0;
    const failed = entry._g9?.failed === true || status === 0;
    // A 304 recorded on a revalidation, with the cached body, is served as what the page saw: a 200.
    if (status === 304 && hasText && content.text.length) status = 200;
    const i = entries.length;
    entries.push({
      failed,
      status: failed ? 0 : status,
      headers: (entry.response?.headers ?? [])
        .filter((h) => !DROP_HEADERS.test(h.name))
        .map((h) => ({ name: h.name, value: String(h.value ?? '') })),
      text: hasText ? content.text : '',
      base64: hasText && content.encoding === 'base64',
      uses: 0,
    });
    const k = keysFor(entry.request?.method, url);
    (exact[k.exact] ??= []).push(i);
    (keys[k.keys] ??= []).push(i);
  }
  return { entries, exact, keys, matchQuery };
}

/** The entry a request gets from a group: the first not served yet, else the last one again. */
function fromGroup(index, group) {
  if (!group?.length) return null;
  for (const i of group) if (index.entries[i].uses === 0) return i;
  return group[group.length - 1];
}

function choose(index, method, url) {
  const k = keysFor(method, url);
  if (index.matchQuery !== false) {
    const hit = fromGroup(index, index.exact[k.exact]);
    if (hit != null) return hit;
    if (index.matchQuery === true) return null;
  }
  return fromGroup(index, index.keys[k.keys]);
}

/**
 * Serve this tab's requests from a HAR: `har`, else (3.13) this tab's own recording.
 *
 * `Fetch.enable` is a heavyweight switch — every request in the tab now waits
 * for us — so the pin is per tab, is cleared on unpin, tab close and detach,
 * and reports how many requests it actually served so a silent no-op is
 * impossible to mistake for a working pin.
 */
export async function pin(tabId, { har, strict = false, filter, matchQuery } = {}) {
  let source = 'har';
  if (!har) {
    if (!netrecord.has(tabId)) {
      throw new Error('pin needs a HAR: har (from record_har), harPath (a HAR file on the browser\'s machine), or this tab\'s recording (record_start … record_stop).');
    }
    har = (await netrecord.toHar(tabId)).har;
    source = 'recording';
  }
  if (!har?.log?.entries?.length) {
    throw new Error('pin needs a HAR with entries. Capture one first with record_start … record_stop, or action:"record_har".');
  }
  if (har.log.entries.length > MAX_ENTRIES) throw new Error(`This HAR has ${har.log.entries.length} entries; a pin serves at most ${MAX_ENTRIES}.`);
  const mq = matchQuery === true ? true : matchQuery === false ? false : null;
  const index = indexHar(har, mq);
  const at = Date.now();
  index.at = at;
  indexes.set(tabId, index);

  await exclusive(tabId, () => session().set({
    [KEY(tabId)]: { strict: !!strict, filter: filter ?? null, matchQuery: mq, served: 0, passed: 0, failed: 0, at, operations: Object.keys(index.exact).length, responses: index.entries.length },
  }));
  await refreshFetch(tabId);
  // A service worker would answer from its own cache, past the pin: requests of the page go to the network (and so to the pin).
  await sendOnLiveSession(tabId, 'Network.setBypassServiceWorker', { bypass: true }).catch(() => {});

  return {
    pinned: true,
    source,
    operations: Object.keys(index.exact).length,
    responses: index.entries.length,
    withBodies: index.entries.filter((e) => e.text).length,
    strict: !!strict,
    matchQuery: mq == null ? 'exact, then keys' : mq ? 'exact' : 'keys',
    filter: filter ?? null,
    ...(strict ? { note: 'Strict: a request the HAR does not hold fails (BlockedByClient) and never reaches the network — the page\'s, its cross-origin frames\' and its workers\'.' } : {}),
  };
}

/**
 * (3.13) Turn Fetch on, narrow it, or off — whatever the tab's pin, rules and guard need now — on the page
 * and every child session. One place decides, so a pin, a rule set and a guard never switch each other off.
 */
export async function refreshFetch(tabId) {
  const state = await stateOf(tabId);
  const rules = await netrules.rulesOf(tabId).catch(() => null);
  const guard = (await netcontrol.guardStatus(tabId).catch(() => ({ guard: false }))).guard;
  const needAll = !!rules?.rules?.length || guard;
  let patterns = null;
  if (needAll) patterns = [{ urlPattern: '*', requestStage: 'Request' }];
  else if (state) patterns = [{ urlPattern: state.filter ? `*${state.filter}*` : '*', requestStage: 'Request' }];
  if (patterns) {
    await ensureDomain(tabId, 'Fetch');
    await send(tabId, 'Fetch.enable', { patterns });
  } else {
    await send(tabId, 'Fetch.disable').catch(() => {});
  }
  await netcontrol.setFetch(tabId, patterns);
  return { enabled: !!patterns };
}

/** Kept for callers of the 3.12 name: rules alone now go through refreshFetch. */
export async function enableForRules(tabId) {
  await refreshFetch(tabId);
  return { enabled: true };
}

/** Is a HAR pinned on this tab? */
export async function isPinned(tabId) {
  return (await stateOf(tabId)) != null;
}

export async function unpin(tabId) {
  const state = await exclusive(tabId, async () => {
    const current = await stateOf(tabId);
    await session().remove(KEY(tabId));
    return current;
  });
  indexes.delete(tabId);
  // Rules and the guard share this Fetch session: refreshFetch keeps it on for them.
  await refreshFetch(tabId).catch(() => {});
  await sendOnLiveSession(tabId, 'Network.setBypassServiceWorker', { bypass: false }).catch(() => {});
  return {
    unpinned: true,
    served: state?.served ?? 0,
    passedThrough: state?.passed ?? 0,
    failed: state?.failed ?? 0,
  };
}

export async function status(tabId) {
  const state = await stateOf(tabId);
  if (!state) return { pinned: false };
  const index = indexes.get(tabId);
  return {
    pinned: true,
    operations: state.operations ?? 0,
    responses: state.responses ?? 0,
    served: state.served,
    passedThrough: state.passed,
    failed: state.failed,
    strict: state.strict,
    ...(index && index.at === state.at ? {} : {
      lost: true,
      note: 'The served HAR is gone from memory (the extension\'s worker restarted): nothing is served from it. ' +
        (state.strict ? 'Strict, so every request fails. ' : 'Requests go to the network. ') + 'Pin again.',
    }),
  };
}

async function stateOf(tabId) {
  const stored = await session().get(KEY(tabId));
  return stored[KEY(tabId)] ?? null;
}

/** The tab is gone: its index with it (the storage key goes with events.js TAB_KEYS). */
export function forget(tabId) {
  indexes.delete(tabId);
}

/**
 * The interception handler, called from the CDP event router — for the page and (3.13) for its child
 * sessions (`sessionId`), whose answers go to that session.
 *
 * Every path here ends in exactly one of `fulfillRequest`, `continueRequest` or
 * `failRequest`. A paused request that is never answered hangs the page
 * forever, so the catch-all at the bottom continues rather than logging and
 * returning — a bug in this file must not be able to freeze the tab.
 *
 * The answers go out on the live session WITHOUT `send()`'s guards. `send()`
 * refuses everything while the user's Stop is on — which made every paused
 * request on a pinned or intercepted tab hang the moment Stop was pressed,
 * freezing the very page the person had stopped the agent to look at. Stop
 * halts the agent; answering the browser is not the agent acting.
 */
export async function onRequestPaused(tabId, params, sessionId = null) {
  const answer = (method, extra = {}) =>
    sendOnLiveSession(tabId, method, { requestId: params.requestId, ...extra }, sessionId);
  const method = params.request?.method;
  const url = params.request?.url;

  // (3.13) The guard first: a private address is refused whatever a rule or the HAR says.
  const refused = await netcontrol.guardVerdict(tabId, url);
  if (refused) {
    await answer('Fetch.failRequest', { errorReason: 'AddressUnreachable' }).catch(() => {});
    return;
  }

  // Rules next, then the pinned HAR, then pass-through.
  //
  // That order is what lets a flow be pinned for determinism AND still force one
  // endpoint to fail. The other order would make the rule unreachable for any
  // request the HAR happened to cover, which is most of them. A `continue` rule
  // ends the rules and goes on to the HAR (or the network): an allow-list.
  try {
    const rule = await netrules.pick(tabId, method, url);
    if (rule) {
      if (rule.delayMs) await new Promise((resolve) => setTimeout(resolve, rule.delayMs));

      if (rule.abort) {
        await answer('Fetch.failRequest', { errorReason: rule.abort });
        return;
      }
      if (rule.status != null) {
        await answer('Fetch.fulfillRequest', {
          responseCode: rule.status,
          responseHeaders: [
            ...rule.headers,
            // Say so in the response itself. A 500 that a rule produced and a 500
            // the server produced are indistinguishable in devtools otherwise, and
            // somebody will eventually chase the wrong one.
            { name: 'x-g9-intercepted', value: rule.label ?? rule.match ?? 'rule' },
          ],
          body: toBase64(rule.body ?? ''),
        });
        return;
      }
      // continue / delay-only: fall through to the HAR and the network, just later.
    }
  } catch {
    // A broken rule must not hang the tab; fall through to the normal paths.
  }

  // Decide under the tab's lock — the use is counted at once, so a parallel
  // request for the same operation gets the NEXT response.
  const decision = await exclusive(tabId, async () => {
    const state = await stateOf(tabId);
    if (!state) return null;
    if (state.filter && !String(url ?? '').includes(state.filter)) return { kind: 'continue', counted: false };
    const index = indexes.get(tabId);
    if (!index || index.at !== state.at) return { kind: state.strict ? 'fail' : 'continue' };
    const i = choose(index, method, url);
    if (i == null) return { kind: state.strict ? 'fail' : 'continue' };
    index.entries[i].uses += 1;
    return { kind: 'fulfill', i, at: state.at };
  }).catch(() => null);

  if (!decision) {
    // Not pinned (any more): a rule or the guard alone holds Fetch, or the disable is in flight.
    await answer('Fetch.continueRequest').catch(() => {});
    return;
  }

  // Answer outside the lock; count only what actually happened.
  let outcome = null;
  try {
    if (decision.kind === 'fulfill') {
      const response = indexes.get(tabId)?.entries[decision.i];
      if (!response) throw new Error('unpinned meanwhile');
      if (response.failed) {
        await answer('Fetch.failRequest', { errorReason: 'Failed' });
      } else {
        await answer('Fetch.fulfillRequest', {
          responseCode: response.status || 200,
          responseHeaders: [...response.headers, { name: 'x-g9-pinned', value: '1' }],
          body: response.base64 ? response.text : toBase64(response.text),
        });
      }
      outcome = 'served';
    } else if (decision.kind === 'fail') {
      await answer('Fetch.failRequest', { errorReason: 'BlockedByClient' });
      outcome = 'failed';
    } else {
      await answer('Fetch.continueRequest');
      outcome = decision.counted === false ? null : 'passed';
    }
  } catch {
    const state = await stateOf(tabId).catch(() => null);
    // Strict means nothing reaches the network, also when serving failed.
    outcome = state?.strict
      ? await answer('Fetch.failRequest', { errorReason: 'BlockedByClient' }).then(() => 'failed', () => null)
      : await answer('Fetch.continueRequest').then(() => 'passed', () => null);
  }

  if (!outcome && decision.kind === 'fulfill') {
    // Neither answer was taken: the request is gone (the page cancelled it, or
    // the tab navigated away). Nothing was served, so the use is given back —
    // the next request for the same operation gets it. Only for the same pin.
    const index = indexes.get(tabId);
    if (index && index.at === decision.at && index.entries[decision.i].uses > 0) index.entries[decision.i].uses -= 1;
  }

  if (outcome) {
    await exclusive(tabId, async () => {
      const state = await stateOf(tabId);
      if (!state) return; // unpinned meanwhile: nothing to count into
      state[outcome] += 1;
      await session().set({ [KEY(tabId)]: state });
    }).catch(() => {});
  }
}

function toBase64(text) {
  const bytes = new TextEncoder().encode(text ?? '');
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
