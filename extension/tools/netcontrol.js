/**
 * (3.13) Network control beyond the page session: child sessions, the Fetch switch, the private-address guard.
 *
 * ## Why child sessions matter
 *
 * `Fetch.enable` and `Network.enable` act on ONE target. A cross-origin iframe (out-of-process), a dedicated
 * worker and a service worker are targets of their own, attached as child sessions (lib/frames.js,
 * platform-cdp). Before 3.13 a paused request on a child was continued unconditionally (events.js): a
 * pinned replay went live inside every cross-origin frame and worker, an `abort` rule did not reach a
 * worker's fetch, and a recording missed the frame's traffic. A consumer that filtered writes for a
 * signed-in flow leaked exactly there (field request, 2026-12-07).
 *
 * Now every child that attaches while the tab has interception on gets the same `Fetch.enable` patterns,
 * and while a recording runs, `Network.enable` — sent synchronously from the attach event, so on a launched
 * engine (Engine 2), where every child is HELD until it is prepared (platform-cdp), the commands are applied
 * before the child's first request. In the person's browser (Engine 1) children are not held: a frame's
 * very first request can race the enable. Service workers attach at the BROWSER level on Engine 2;
 * `platform.debugger.adoptWorkers` makes those of the tab's browser context children of the tab while
 * interception is on (one tab per context decides for them: the first one that turned it on).
 *
 * ## The guard
 *
 * `guard` fails a request whose host is, or resolves to, a private, loopback, link-local, shared (CGNAT),
 * unspecified or unique-local address, or a CIDR the caller adds (a container's host gateway). The check
 * runs on every paused request — the page's and its children's, redirects included — before any rule.
 * It resolves names with the daemon's resolver (Engine 2); the browser resolves again on its own, so a
 * hostile DNS that answers differently the second time (rebinding) can pass it. It is a second layer: the
 * first is an egress proxy that refuses private ranges (`browser_engine action:"context" proxy:…`).
 * In the person's browser (Engine 1) there is no resolver: only IP literals and `localhost` are refused,
 * and the result says so.
 */

import { platform } from '../lib/platform.js';
import { sendOnLiveSession } from '../lib/cdp.js';

const CHILD_TYPES = new Set(['iframe', 'worker', 'service_worker', 'shared_worker']);

/** tabId → Map(sessionId → { type, url }) — every child session of the tab the tool layer has seen attach. */
const children = new Map();
/** tabId → the Fetch.enable patterns in force on the page (mirrored here so a child is armed synchronously). */
const fetchPatterns = new Map();
/** tabId → the Network.enable params children get while a recording runs. */
const childNetwork = new Map();
/** tabId → guard state { cidrs, blocked, checked, at }. Memory first, session storage behind it. */
const guards = new Map();

const GUARD_KEY = (tabId) => `netguard:${tabId}`;

function fire(tabId, method, params, sessionId) {
  try {
    const sent = sendOnLiveSession(tabId, method, params, sessionId);
    if (sent && typeof sent.catch === 'function') return sent.catch(() => {});
  } catch {
    /* the session is gone */
  }
  return Promise.resolve();
}

// ------------------------------------------------------------------ children

/** events.js: a child target attached to the tab (`params` is Target.attachedToTarget's). Synchronous. */
export function onChildAttached(tabId, params) {
  const info = params?.targetInfo;
  const sessionId = params?.sessionId;
  if (!info || !sessionId || !CHILD_TYPES.has(info.type)) return;
  let map = children.get(tabId);
  if (!map) children.set(tabId, (map = new Map()));
  map.set(sessionId, { type: info.type, url: info.url ?? '' });
  // Sent now, before anything awaits: on Engine 2 the child is held until after this event's listeners ran.
  const net = childNetwork.get(tabId);
  if (net) fire(tabId, 'Network.enable', net, sessionId);
  const patterns = fetchPatterns.get(tabId);
  if (patterns) fire(tabId, 'Fetch.enable', { patterns }, sessionId);
}

export function onChildDetached(tabId, params) {
  children.get(tabId)?.delete(params?.sessionId);
}

/** → [{ sessionId, type, url }] */
export function childrenOf(tabId) {
  return [...(children.get(tabId) ?? new Map())].map(([sessionId, c]) => ({ sessionId, ...c }));
}

/** The tab's debugger session died: its children with it. Interception state is re-armed by its owners. */
export function forgetChildren(tabId) {
  children.delete(tabId);
}

/** The tab is gone. */
export function forgetTab(tabId) {
  children.delete(tabId);
  fetchPatterns.delete(tabId);
  childNetwork.delete(tabId);
  guards.delete(tabId);
}

/**
 * The tab's Fetch interception changed: `patterns` (an array) is now in force on the page, or null (off).
 * Every known child follows; on Engine 2 the context's service workers become children of the tab.
 */
export async function setFetch(tabId, patterns) {
  if (patterns) fetchPatterns.set(tabId, patterns);
  else fetchPatterns.delete(tabId);
  await Promise.resolve(platform.debugger.adoptWorkers?.(tabId, !!patterns)).catch(() => {});
  await Promise.all(childrenOf(tabId).map((c) => (patterns
    ? fire(tabId, 'Fetch.enable', { patterns }, c.sessionId)
    : fire(tabId, 'Fetch.disable', {}, c.sessionId))));
}

export function fetchActive(tabId) {
  return fetchPatterns.has(tabId);
}

/** A recording started (params) or stopped (null): children capture network while it runs. */
export async function setChildNetwork(tabId, params) {
  if (params) childNetwork.set(tabId, params);
  else childNetwork.delete(tabId);
  if (!params) return;
  await Promise.resolve(platform.debugger.adoptWorkers?.(tabId, true)).catch(() => {});
  await Promise.all(childrenOf(tabId).map((c) => fire(tabId, 'Network.enable', params, c.sessionId)));
}

// ------------------------------------------------------------------ the guard

/** Parse "a.b.c.d/n" or an IPv6 "x::y/n" into { v, bits: BigInt, len }. Throws on nonsense. */
export function parseCidr(text) {
  const [addr, lenText] = String(text).trim().split('/');
  const ip = parseIp(addr);
  if (!ip) throw new Error(`"${text}" is not a CIDR (e.g. "172.17.0.1/32" or "fd00::/8").`);
  const max = ip.v === 4 ? 32 : 128;
  const len = lenText == null ? max : Number(lenText);
  if (!Number.isInteger(len) || len < 0 || len > max) throw new Error(`"${text}" has a prefix length outside 0–${max}.`);
  return { v: ip.v, bits: ip.bits, len, text: `${addr}/${len}` };
}

/** → { v: 4|6, bits: BigInt } or null. IPv4-mapped IPv6 (::ffff:a.b.c.d) is returned as the IPv4 it carries. */
export function parseIp(text) {
  let s = String(text ?? '').trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    const parts = s.split('.').map(Number);
    if (parts.some((p) => p > 255)) return null;
    return { v: 4, bits: parts.reduce((acc, p) => (acc << 8n) | BigInt(p), 0n) };
  }
  if (!s.includes(':')) return null;
  // An embedded IPv4 tail (::ffff:10.0.0.1).
  const tail = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (tail) {
    const v4 = parseIp(tail[2]);
    if (!v4) return null;
    s = `${tail[1]}${((v4.bits >> 16n) & 0xffffn).toString(16)}:${(v4.bits & 0xffffn).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  const bits = groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n);
  if (bits >> 32n === 0xffffn) return { v: 4, bits: bits & 0xffffffffn }; // ::ffff:a.b.c.d
  return { v: 6, bits };
}

const PRIVATE = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '255.255.255.255/32',
  '::/128', '::1/128', 'fc00::/7', 'fe80::/10',
].map(parseCidr);

function inCidr(ip, cidr) {
  if (ip.v !== cidr.v) return false;
  const width = BigInt(cidr.v === 4 ? 32 : 128);
  const shift = width - BigInt(cidr.len);
  return (ip.bits >> shift) === (cidr.bits >> shift);
}

/** Is this address private by the built-in list or one of `extra` (parsed CIDRs)? → the matching CIDR text or null. */
export function privateRange(ipText, extra = []) {
  const ip = parseIp(ipText);
  if (!ip) return null;
  for (const c of [...PRIVATE, ...extra]) if (inCidr(ip, c)) return c.text;
  return null;
}

/** Turn the guard on (cidrs: extra ranges) or off for a tab. */
export async function setGuard(tabId, { on = true, cidrs = [] } = {}) {
  if (!on) {
    guards.delete(tabId);
    await platform.storage.session.remove(GUARD_KEY(tabId)).catch(() => {});
    return { guard: false };
  }
  if (!Array.isArray(cidrs)) throw new Error('cidrs must be an array of CIDR strings, e.g. ["172.17.0.1/32"].');
  const extra = cidrs.map(parseCidr);
  const state = { cidrs: extra.map((c) => c.text), blocked: 0, checked: 0, at: Date.now() };
  guards.set(tabId, { ...state, parsed: extra });
  await platform.storage.session.set({ [GUARD_KEY(tabId)]: state });
  const resolves = typeof platform.net?.lookup === 'function';
  return {
    guard: true,
    cidrs: state.cidrs,
    resolvesNames: resolves,
    ...(resolves ? {} : { note: 'This engine has no resolver (the person\'s browser): only IP literals and localhost are refused. Use a launched engine for name checks.' }),
  };
}

async function guardOf(tabId) {
  const mem = guards.get(tabId);
  if (mem) return mem;
  const stored = (await platform.storage.session.get(GUARD_KEY(tabId)).catch(() => ({})))[GUARD_KEY(tabId)];
  if (!stored) return null;
  const restored = { ...stored, parsed: (stored.cidrs ?? []).map(parseCidr) };
  guards.set(tabId, restored);
  return restored;
}

export async function guardStatus(tabId) {
  const g = await guardOf(tabId);
  return g ? { guard: true, cidrs: g.cidrs, checked: g.checked, blocked: g.blocked } : { guard: false };
}

/** Copy the guard of `fromTabId` to `toTabId` (a tab the page opened). */
export async function copyGuard(fromTabId, toTabId) {
  const g = await guardOf(fromTabId);
  if (!g) return false;
  const state = { cidrs: g.cidrs, blocked: 0, checked: 0, at: Date.now() };
  guards.set(toTabId, { ...state, parsed: g.parsed });
  await platform.storage.session.set({ [GUARD_KEY(toTabId)]: state }).catch(() => {});
  return true;
}

export function guardOnSync(tabId) {
  return guards.has(tabId);
}

const lookups = new Map(); // host → { at, addresses }
const LOOKUP_TTL_MS = 30_000;

async function addressesOf(host) {
  const cached = lookups.get(host);
  if (cached && Date.now() - cached.at < LOOKUP_TTL_MS) return cached.addresses;
  let addresses = [];
  try {
    addresses = (await platform.net.lookup(host)) ?? [];
  } catch {
    addresses = []; // unresolvable: the browser fails it too
  }
  lookups.set(host, { at: Date.now(), addresses });
  if (lookups.size > 2000) lookups.delete(lookups.keys().next().value);
  return addresses;
}

/**
 * Should this request be refused by the tab's guard? → null (no guard, or allowed) or { reason } (refuse).
 * Never throws.
 */
export async function guardVerdict(tabId, url) {
  try {
    const g = await guardOf(tabId);
    if (!g) return null;
    g.checked += 1;
    let host;
    try {
      const u = new URL(url);
      if (!/^(https?|wss?|ftp):$/.test(u.protocol)) return null; // data:, blob:, chrome-extension: never leave the browser
      host = u.hostname;
    } catch {
      return null;
    }
    const bare = host.replace(/^\[|\]$/g, '');
    let hit = null;
    if (parseIp(bare)) hit = privateRange(bare, g.parsed);
    else if (/^localhost$|\.localhost$/i.test(bare)) hit = 'localhost';
    else if (typeof platform.net?.lookup === 'function') {
      for (const a of await addressesOf(bare)) {
        hit = privateRange(a, g.parsed);
        if (hit) { hit = `${a} in ${hit}`; break; }
      }
    }
    if (!hit) return null;
    g.blocked += 1;
    return { reason: `${host} is a private address (${hit})` };
  } catch {
    return null;
  }
}
