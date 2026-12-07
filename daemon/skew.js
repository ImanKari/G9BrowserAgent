/**
 * (3.11) Version skew between the daemon and the extension a call is relayed to.
 *
 * Field report: an agent's daemon was 3.10.0, the tab was in the person's browser whose EXTENSION was
 * still 3.9.x, and `browser_navigate wait response:` was refused with 3.9's text ("waitFor needs text,
 * selector, …"). browser_status already said `versionMismatch`; the failing call said nothing, so the
 * agent concluded 3.10.0 was broken. Engine 1 runs the tool code of the EXTENSION — the daemon only
 * routes — so every error of a relayed call to an extension of another version now names the skew, and
 * the first successful one per agent connection and extension version carries a `notice`.
 *
 * `ARGUMENTS_SINCE`: the schema keys (and action values) each version added, read off mcp/tools.js of
 * the released commits (3.8.8 → 3.9.5 added none). An argument the call carries that is newer than the
 * extension is the likely cause of its error. Keys the daemon itself consumes and never relays
 * (`browser_console expressionFile`, `browser_tabs action:"restore"`, `browser_engine profileFrom`) are
 * left out. Add a line here when a release adds an argument the extension's tool code reads.
 */

export const ARGUMENTS_SINCE = Object.freeze({
  '3.9.6': ['browser_emulate.reducedMotion'],
  '3.10.0': [
    'browser_tabs.newWindow',
    'browser_navigate.response', 'browser_navigate.stallMs',
    'browser_console.action=inject', 'browser_console.action=injected', 'browser_console.action=uninject',
    'browser_console.name', 'browser_console.runNow', 'browser_console.all',
  ],
  '3.11.0': [
    'browser_navigate.anyOf', 'browser_navigate.failText', 'browser_navigate.quietMs', 'browser_navigate.settled',
    'browser_navigate.stableMs', 'browser_navigate.busy', 'browser_navigate.navigated', 'browser_navigate.from',
    'browser_navigate.requireChange', 'browser_network.ref', 'browser_network.selector', 'browser_network.recoverPartial',
    'browser_network.removePartial',
  ],
  '3.13.0': [
    'browser_network.action=record_start', 'browser_network.action=record_stop', 'browser_network.action=guard',
    'browser_network.matchQuery', 'browser_network.maxBodyBytes', 'browser_network.maxTotalBytes', 'browser_network.maxEntries',
    'browser_network.append', 'browser_network.cidrs', 'browser_network.on',
  ],
  '3.14.0': ['browser_screenshot.format=pdf', 'browser_screenshot.pdf'],
});

/** Compare dotted versions numerically: <0, 0, >0. A part that is not a number compares as 0. */
export function compareVersions(a, b) {
  const pa = String(a ?? '').split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = String(b ?? '').split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The skew between an extension and the daemon, or null when they agree (or the extension did not say). */
export function skewOf(extVersion, daemonVersion) {
  if (!extVersion || !daemonVersion || extVersion === daemonVersion) return null;
  return { extension: String(extVersion), daemon: String(daemonVersion), older: compareVersions(extVersion, daemonVersion) < 0 };
}

/** The arguments of this call that are newer than `extVersion`: [{ key, since }]. */
export function newerArguments(tool, args = {}, extVersion) {
  const out = [];
  for (const [since, keys] of Object.entries(ARGUMENTS_SINCE)) {
    if (compareVersions(since, extVersion) <= 0) continue;
    for (const key of keys) {
      const [t, rest] = key.split('.');
      if (t !== tool) continue;
      const [name, value] = rest.split('=');
      if (value != null ? args?.[name] === value : args?.[name] !== undefined) out.push({ key: value != null ? `${name}:"${value}"` : name, since });
    }
  }
  return out;
}

const RELOAD = 'Reload the extension: chrome://extensions or edge://extensions → G9BrowserAgent → Reload (or restart the browser); ' +
  'a copy the G9BrowserAgent app manages is reloaded by its update.';

/** The sentence every error (and the first result) of a skewed relayed call carries. */
export function skewText(skew, { tool = null, args = {} } = {}) {
  const head = `This tab is in the extension v${skew.extension} while the daemon is v${skew.daemon}: the extension ran its own ` +
    `(${skew.older ? 'older' : 'newer'}) tool code. ${RELOAD}`;
  const newer = skew.older && tool ? newerArguments(tool, args, skew.extension) : [];
  if (!newer.length) return head;
  const names = newer.map((n) => `${n.key} (new in v${n.since})`).join(', ');
  return `${head} Likely cause: v${skew.extension} does not know ${names}, so its tool code ignored or refused ${newer.length > 1 ? 'them' : 'it'}.`;
}
