/**
 * Changing the network on purpose: force a 500, stall a call, mock a payload.
 *
 * ## Why this is separate from pinning
 *
 * `netpin.js` answers "did the CLIENT change?" by freezing the backend. This
 * file answers the opposite question: "what does the UI do when the backend
 * misbehaves?" Pinning replays what the server *did*; rules produce what it
 * *never does on demand* — a 500, a 429, a timeout, an empty list.
 *
 * They share one `Fetch` session because two interceptors on one tab would
 * fight over the same paused request and one of them would lose. Rules are
 * consulted FIRST, then the pinned HAR, then pass-through. That order is the
 * useful one: pin a flow for determinism and still force one endpoint to fail,
 * which is exactly how an error path gets tested reproducibly.
 *
 * ## What a rule may do, and what it may not
 *
 * A rule matches on method and a URL substring, and then either fulfils the
 * request with a status/body you chose, fails it with a network-level error, or
 * delays it. (3.13) It may also match a host (exact, or `*.example.test` for the
 * domain and its subdomains), a regular expression over the URL, a method list
 * (`methods`) or everything but some (`notMethods`), and `continue: true` ends the
 * rules for that request and lets it go on (to a pinned HAR, else the network):
 * with a catch-all `abort` after it, that is an allow-list. First match wins.
 * Deliberately NOT a general rewriting language: no regex captures,
 * no scripting, no header arithmetic. A test that needs those is describing a
 * different backend, and the honest way to test against a different backend is
 * to point at one.
 *
 * ## `times` and why the default is "every time"
 *
 * A rule with `times: 1` fires once and then steps aside, which is how "the
 * first save fails, the retry succeeds" gets written. Left unset, a rule
 * applies to every match — the common case, and the one where forgetting to set
 * a count would otherwise silently test only the first request.
 */

import { platform } from '../lib/platform.js';

const session = () => platform.storage.session;

const KEY = (tabId) => `netrules:${tabId}`;

/**
 * One tab's rule state changes one step at a time.
 *
 * `pick` is read-modify-write (it counts the hit), and paused requests arrive
 * in parallel: two requests matching a `times: 1` rule both read `fired: 0`
 * and BOTH failed — so "the first save fails, the retry succeeds" failed the
 * retry too. And a `pick` that read the rules just before `clear_intercept`
 * wrote them back afterwards, resurrecting rules the agent had cleared. No CDP
 * traffic ever runs inside this, only storage, so it cannot stall a request.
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

/**
 * (3.13) 500, was 40: an allow-list of a site's hosts and paths is a long list of `continue` rules,
 * and the rules are only walked until the first match. More than this is a mock server.
 */
const MAX_RULES = 500;

/** A stall long enough to trip any real timeout without hanging a suite. */
const MAX_DELAY_MS = 60_000;

/**
 * Network-level failures a rule may produce.
 *
 * These are the CDP `ErrorReason` values that correspond to something a real
 * network does. `Failed` is the generic one and the right default: it is what a
 * dropped connection looks like to `fetch`.
 */
const ERROR_REASONS = new Set([
  'Failed', 'Aborted', 'TimedOut', 'AccessDenied', 'ConnectionClosed',
  'ConnectionReset', 'ConnectionRefused', 'ConnectionAborted', 'ConnectionFailed',
  'NameNotResolved', 'InternetDisconnected', 'AddressUnreachable', 'BlockedByClient',
]);

/**
 * Validate and store the rules for a tab.
 *
 * Validation is strict and loud. A mistyped rule that silently never matches is
 * the worst outcome here: the test passes, the error path was never exercised,
 * and nobody finds out until production.
 */
export function normaliseRules(rules, { already = 0 } = {}) {
  if (!Array.isArray(rules) || rules.length === 0) {
    throw new Error('action:"intercept" needs a non-empty "rules" array. Each rule needs "match", "host" or "regex".');
  }
  if (rules.length + already > MAX_RULES) {
    throw new Error(`${rules.length + already} rules is more than this is for (max ${MAX_RULES}). Point the app at a mock server instead.`);
  }

  return rules.map((rule, i) => {
    const where = `rules[${i}]`;
    if (!rule || typeof rule !== 'object') throw new Error(`${where} is not an object.`);

    const match = typeof rule.match === 'string' ? rule.match.trim() : '';
    const host = typeof rule.host === 'string' ? rule.host.trim().toLowerCase() : '';
    const regex = typeof rule.regex === 'string' ? rule.regex : '';
    if (!match && !host && !regex) {
      throw new Error(`${where} needs "match" (a URL substring, e.g. "/api/orders", or "*" for every request), "host" or "regex".`);
    }
    if (host && !/^(\*\.)?[a-z0-9.\-:\[\]]+$/.test(host)) throw new Error(`${where} host "${rule.host}" is not a host name (e.g. "api.example.test" or "*.example.test").`);
    if (regex) {
      try {
        new RegExp(regex, rule.ignoreCase ? 'i' : '');
      } catch (err) {
        throw new Error(`${where} regex is not a valid regular expression: ${err.message}`);
      }
    }

    const method = rule.method ? String(rule.method).toUpperCase() : null;
    const listOf = (v, name) => {
      if (v == null) return null;
      if (!Array.isArray(v) || !v.length) throw new Error(`${where} ${name} must be a non-empty array of methods, e.g. ["GET","HEAD"].`);
      return v.map((m) => String(m).toUpperCase());
    };
    const methods = listOf(rule.methods, 'methods');
    const notMethods = listOf(rule.notMethods, 'notMethods');

    const hasFulfil = rule.status != null || rule.body != null || rule.headers != null;
    const hasAbort = rule.abort != null && rule.abort !== false;
    const hasDelay = rule.delayMs != null;
    const hasContinue = rule.continue === true;

    if (hasFulfil && hasAbort) {
      throw new Error(`${where} both fulfils and aborts. A request gets one outcome; pick "status"/"body" or "abort".`);
    }
    if (hasContinue && (hasFulfil || hasAbort)) {
      throw new Error(`${where} both continues and ${hasAbort ? 'aborts' : 'fulfils'}. A request gets one outcome.`);
    }
    if (!hasFulfil && !hasAbort && !hasDelay && !hasContinue) {
      throw new Error(
        `${where} does nothing. Give it "status" (e.g. 500), "abort" (e.g. "TimedOut"), "delayMs", or "continue": true.`,
      );
    }

    const status = rule.status != null ? Number(rule.status) : null;
    if (status != null && (!Number.isInteger(status) || status < 100 || status > 599)) {
      throw new Error(`${where} has status ${rule.status}, which is not an HTTP status code.`);
    }

    let abort = null;
    if (hasAbort) {
      abort = rule.abort === true ? 'Failed' : String(rule.abort);
      if (!ERROR_REASONS.has(abort)) {
        throw new Error(`${where} abort "${abort}" is not a network error. One of: ${[...ERROR_REASONS].join(', ')}.`);
      }
    }

    const delayMs = hasDelay ? Number(rule.delayMs) : 0;
    if (hasDelay && (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > MAX_DELAY_MS)) {
      throw new Error(`${where} delayMs must be between 0 and ${MAX_DELAY_MS}.`);
    }

    const headers = rule.headers && typeof rule.headers === 'object'
      ? Object.entries(rule.headers).map(([name, value]) => ({ name: String(name), value: String(value) }))
      : [];

    // A body with no status is almost always meant as a 200 replacement.
    const effectiveStatus = status ?? (rule.body != null ? 200 : null);

    return {
      match: match || null,
      host: host || null,
      regex: regex || null,
      ignoreCase: !!rule.ignoreCase,
      method,
      methods,
      notMethods,
      continue: hasContinue,
      status: effectiveStatus,
      body: rule.body != null ? String(rule.body) : null,
      headers,
      abort,
      delayMs,
      times: rule.times != null ? Math.max(1, Number(rule.times)) : null,
      fired: 0,
      label: rule.label ? String(rule.label) : null,
    };
  });
}

/** Replace the tab's rules, or (3.13) `append` them after the ones it has. */
export async function setRules(tabId, rules, { append = false } = {}) {
  const all = await exclusive(tabId, async () => {
    const current = append ? (await rulesOf(tabId))?.rules ?? [] : [];
    const list = [...current, ...normaliseRules(rules, { already: current.length })];
    await session().set({ [KEY(tabId)]: { rules: list, at: Date.now() } });
    return list;
  });
  return {
    intercepting: true,
    ...(append ? { appended: rules.length } : {}),
    rules: all.length > 60 ? `${all.length} rules (intercept_status lists them)` : all.map(summarise),
  };
}

/** (3.13) Copy the rules of `fromTabId` to `toTabId` — a tab the page opened inherits its opener's. */
export async function copyRules(fromTabId, toTabId) {
  const state = await rulesOf(fromTabId);
  if (!state?.rules?.length) return false;
  await exclusive(toTabId, () => session().set({ [KEY(toTabId)]: { rules: state.rules.map((r) => ({ ...r, fired: 0 })), at: Date.now(), inheritedFrom: fromTabId } }));
  return true;
}

export async function clearRules(tabId) {
  const state = await exclusive(tabId, async () => {
    const current = await rulesOf(tabId);
    await session().remove(KEY(tabId));
    return current;
  });
  return {
    cleared: true,
    rules: (state?.rules ?? []).map(summarise),
  };
}

export async function rulesStatus(tabId) {
  const state = await rulesOf(tabId);
  if (!state) return { intercepting: false };
  return { intercepting: true, rules: state.rules.map(summarise) };
}

export async function rulesOf(tabId) {
  const stored = await session().get(KEY(tabId));
  return stored[KEY(tabId)] ?? null;
}

/**
 * Find the first rule that should act on this request, and count the hit.
 *
 * Returns `null` when no rule applies, which is the signal for the caller to
 * fall through to the pinned HAR. Exhausted rules (`times` reached) are skipped
 * rather than removed, so `status` can still show that they fired and how often
 * — a rule that silently disappears after use makes a report unreadable.
 */
export function pick(tabId, method, url) {
  return exclusive(tabId, async () => {
    const state = await rulesOf(tabId);
    if (!state?.rules?.length) return null;

    const upper = String(method ?? '').toUpperCase();
    const target = String(url ?? '');

    let host = null;
    for (const rule of state.rules) {
      if (rule.times != null && rule.fired >= rule.times) continue;
      if (rule.method && rule.method !== upper) continue;
      if (rule.methods && !rule.methods.includes(upper)) continue;
      if (rule.notMethods && rule.notMethods.includes(upper)) continue;
      if (rule.match && rule.match !== '*' && !target.includes(rule.match)) continue;
      if (rule.host) {
        if (host == null) {
          try { host = new URL(target).hostname.toLowerCase(); } catch { host = ''; }
        }
        if (!hostMatches(rule.host, host)) continue;
      }
      if (rule.regex && !regexOf(rule).test(target)) continue;

      rule.fired += 1;
      await session().set({ [KEY(tabId)]: state });
      return rule;
    }
    return null;
  });
}

/** "api.example.test" exactly, or "*.example.test" = example.test and every subdomain. */
export function hostMatches(pattern, host) {
  if (pattern.startsWith('*.')) {
    const base = pattern.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }
  return host === pattern;
}

const compiled = new Map();
function regexOf(rule) {
  const key = `${rule.ignoreCase ? 'i' : ''}/${rule.regex}`;
  let re = compiled.get(key);
  if (!re) {
    re = new RegExp(rule.regex, rule.ignoreCase ? 'i' : '');
    compiled.set(key, re);
    if (compiled.size > 1000) compiled.delete(compiled.keys().next().value);
  }
  return re;
}

function summarise(rule) {
  if (rule.continue) {
    return {
      ...where(rule),
      action: rule.delayMs ? `continue after ${rule.delayMs}ms` : 'continue',
      fired: rule.fired,
      limit: rule.times ?? 'every time',
      label: rule.label,
    };
  }
  const action = rule.abort
    ? `abort ${rule.abort}`
    : rule.status != null
      ? `respond ${rule.status}`
      : `delay ${rule.delayMs}ms`;
  return {
    ...where(rule),
    action: rule.delayMs && !rule.abort && rule.status == null ? action : (rule.delayMs ? `${action} after ${rule.delayMs}ms` : action),
    fired: rule.fired,
    limit: rule.times ?? 'every time',
    label: rule.label,
  };
}

function where(rule) {
  return {
    ...(rule.match ? { match: rule.match } : {}),
    ...(rule.host ? { host: rule.host } : {}),
    ...(rule.regex ? { regex: rule.regex } : {}),
    method: rule.methods ? rule.methods.join('|') : rule.notMethods ? `not ${rule.notMethods.join('|')}` : rule.method ?? 'ANY',
  };
}
