/**
 * (3.13) Whole-page recording: record a visit once, with every body, and serve it back many times (netpin.js).
 *
 * ## Why this is not the network buffer
 *
 * The buffer (observe.js) is for READING traffic: 400 requests, headers and timing, kept in session storage
 * and written in batches. A recording is for REPLAYING it, and a replay that misses one stylesheet renders a
 * different page. The buffer could not do that: its HAR dropped every body that starts with `<` (the document,
 * SVG, XML), omitted binary bodies (fonts, images), cut a body at 512 KB and the whole export at 8 MB, and
 * fetched bodies only at export time, when Chromium had often evicted them. A pinned replay of a real page
 * served nothing (field request, 2026-12-07: one visit per client site, then 14 viewports, a 200-step width
 * sweep and the accessibility checks from the recording).
 *
 * So a recording is its own thing:
 * - **explicit**: `record_start` … `record_stop`. Nothing before the start is in it (a sign-in POST made
 *   earlier never is), nothing after the stop.
 * - **in memory**, never in session storage: tens of megabytes of bodies copied on every write would stall
 *   the daemon (observe.js "batching"). It dies with the tab, the browser or — in the person's browser — a
 *   restart of the extension's worker; `record_har savePath:` keeps it on disk.
 * - **bodies fetched when each response finishes** (`Network.loadingFinished`), on the session it came from
 *   (a cross-origin frame's, a worker's), as text or base64 — before Chromium can evict them.
 * - **bounded, and honest about it**: per body (default 10 MB), in total (default 64 MB, at most 512 MB) and in
 *   entries (default 3000, at most 20000). What a bound left out is counted and named in every result.
 * - **redirects are entries of their own** (the 30x hop and the final request), so a replay follows them.
 */

import { platform } from '../lib/platform.js';
import { sendOnLiveSession, ensureDomain } from '../lib/cdp.js';
import * as netcontrol from './netcontrol.js';

const MB = 1024 * 1024;
export const LIMITS = {
  maxBodyBytes: { def: 10 * MB, max: 100 * MB },
  maxTotalBytes: { def: 64 * MB, max: 512 * MB },
  maxEntries: { def: 3000, max: 20000 },
};
/** How long an export or a stop waits for bodies still being read. */
const DRAIN_MS = 10_000;

/** tabId → recording */
const recordings = new Map();

function bound(value, { def, max }, name) {
  if (value == null) return def;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number (default ${def}, at most ${max}).`);
  return Math.min(Math.floor(n), max);
}

/** Start (or restart) the tab's recording. Anything recorded before on this tab is dropped. */
export async function start(tabId, args = {}) {
  const opts = {
    maxBodyBytes: bound(args.maxBodyBytes, LIMITS.maxBodyBytes, 'maxBodyBytes'),
    maxTotalBytes: bound(args.maxTotalBytes, LIMITS.maxTotalBytes, 'maxTotalBytes'),
    maxEntries: bound(args.maxEntries, LIMITS.maxEntries, 'maxEntries'),
    filter: args.filter ? String(args.filter) : null,
  };
  const rec = {
    active: true,
    startedAt: Date.now(),
    stoppedAt: null,
    opts,
    entries: new Map(), // key → entry (key = requestId, or requestId#n for a redirect hop)
    hops: new Map(), // requestId → number of redirect hops so far
    byId: new Map(), // requestId → the entry key it is recorded under (across sessions)
    bytes: 0,
    pending: new Set(),
    left: { overEntries: 0, bodyTooLarge: 0, overTotal: 0, bodyUnavailable: 0 },
  };
  recordings.set(tabId, rec);
  // Bodies must still be in Chromium's buffer when the response finishes: give the buffer room.
  const net = { maxTotalBufferSize: Math.min(opts.maxTotalBytes * 2, 1024 * MB), maxResourceBufferSize: Math.min(opts.maxBodyBytes, 512 * MB) };
  await ensureDomain(tabId, 'Network').catch(() => {});
  await sendOnLiveSession(tabId, 'Network.enable', net).catch(() => {});
  await netcontrol.setChildNetwork(tabId, net);
  return { recording: true, ...opts, note: 'Recording from now on. Load the page (browser_navigate), then record_stop; record_har exports it, pin serves it.' };
}

/** Stop the tab's recording; what it holds stays until the next record_start or the tab closes. */
export async function stop(tabId) {
  const rec = recordings.get(tabId);
  if (!rec) throw new Error('No recording on this tab. Start one with action:"record_start".');
  if (rec.active) {
    rec.active = false;
    rec.stoppedAt = Date.now();
    await netcontrol.setChildNetwork(tabId, null);
  }
  await drain(rec);
  return summary(rec);
}

export function has(tabId) {
  return recordings.has(tabId);
}

export function forget(tabId) {
  recordings.delete(tabId);
}

export function status(tabId) {
  const rec = recordings.get(tabId);
  return rec ? summary(rec) : { recording: false, entries: 0 };
}

function summary(rec) {
  const left = Object.fromEntries(Object.entries(rec.left).filter(([, n]) => n));
  return {
    recording: rec.active,
    entries: rec.entries.size,
    bodyBytes: rec.bytes,
    startedAt: new Date(rec.startedAt).toISOString(),
    ...(rec.stoppedAt ? { stoppedAt: new Date(rec.stoppedAt).toISOString() } : {}),
    limits: { maxBodyBytes: rec.opts.maxBodyBytes, maxTotalBytes: rec.opts.maxTotalBytes, maxEntries: rec.opts.maxEntries },
    ...(Object.keys(left).length ? { leftOut: left, note: leftNote(left) } : {}),
  };
}

function leftNote(left) {
  const parts = [];
  if (left.overEntries) parts.push(`${left.overEntries} request(s) after maxEntries`);
  if (left.bodyTooLarge) parts.push(`${left.bodyTooLarge} body(ies) over maxBodyBytes`);
  if (left.overTotal) parts.push(`${left.overTotal} body(ies) after maxTotalBytes`);
  if (left.bodyUnavailable) parts.push(`${left.bodyUnavailable} body(ies) the browser no longer had`);
  return `Not complete: ${parts.join(', ')}. Raise the limit on record_start and record again, or a strict pin will fail those requests.`;
}

async function drain(rec) {
  if (!rec.pending.size) return;
  let timer;
  await Promise.race([
    Promise.allSettled([...rec.pending]),
    new Promise((resolve) => { timer = setTimeout(resolve, DRAIN_MS); }),
  ]);
  clearTimeout(timer);
}

/** events.js: every CDP event of the tab (sessionId set for a child session). Cheap when nothing records. */
export function ingest(tabId, sessionId, method, params) {
  const rec = recordings.get(tabId);
  if (!rec?.active || !method.startsWith('Network.')) return;
  const id = params?.requestId;
  if (!id) return;
  // A child's request ids are kept under its session. But one request can be reported on TWO sessions: a
  // cross-origin frame's document and a worker's script are announced on the parent and answered on the child
  // (live, Edge 158: both were recorded without a body, the worker script without even a status). So an event
  // that matches nothing under its own session joins the entry the same id has elsewhere.
  const own = sessionId ? `${sessionId}:${id}` : id;
  const known = rec.entries.has(own) ? own : rec.byId.get(id);
  const rid = method === 'Network.requestWillBeSent' && !known ? own : (known ?? own);
  if (known && known !== own && sessionId) {
    const e = rec.entries.get(known);
    if (e && e.sessionId !== sessionId) e.altSession = sessionId;
  }
  switch (method) {
    case 'Network.requestWillBeSent': {
      const current = rec.entries.get(rid);
      if (current && !params.redirectResponse) return; // the same request, seen again on another session
      if (current && params.redirectResponse) {
        // The previous hop ended in a redirect: it becomes an entry of its own.
        const n = (rec.hops.get(rid) ?? 0) + 1;
        rec.hops.set(rid, n);
        rec.entries.delete(rid);
        Object.assign(current, responseFields(params.redirectResponse), { finishedAt: params.timestamp, redirectURL: params.request?.url ?? '' });
        rec.entries.set(`${rid}#${n}`, current);
        rec.byId.set(id, rid);
      }
      const url = params.request?.url ?? '';
      if (!current && rec.opts.filter && !url.includes(rec.opts.filter)) return;
      if (/^data:/i.test(url)) return; // served by the browser itself, never fetched
      if (rec.entries.size >= rec.opts.maxEntries) {
        rec.left.overEntries += 1;
        return;
      }
      rec.byId.set(id, rid);
      rec.entries.set(rid, {
        requestId: id,
        sessionId: sessionId ?? null,
        url,
        method: params.request?.method ?? 'GET',
        requestHeaders: params.request?.headers ?? {},
        postData: params.request?.postData ?? null,
        hasPostData: !!params.request?.hasPostData,
        resourceType: params.type ?? null,
        startedAt: params.timestamp,
        wallTime: params.wallTime,
        status: null,
      });
      return;
    }
    case 'Network.responseReceived': {
      const e = rec.entries.get(rid);
      if (e) Object.assign(e, responseFields(params.response));
      return;
    }
    case 'Network.loadingFinished': {
      const e = rec.entries.get(rid);
      if (!e) return;
      e.finishedAt = params.timestamp;
      e.encodedDataLength = params.encodedDataLength;
      if (e.reading) return; // finished on both of its sessions: read once
      e.reading = true;
      const work = readBody(tabId, rec, e, id).finally(() => rec.pending.delete(work));
      rec.pending.add(work);
      return;
    }
    case 'Network.loadingFailed': {
      const e = rec.entries.get(rid);
      if (!e) return;
      Object.assign(e, { failed: true, errorText: params.errorText, canceled: !!params.canceled, finishedAt: params.timestamp });
      return;
    }
    default:
  }
}

function responseFields(r = {}) {
  return {
    status: r.status,
    statusText: r.statusText ?? '',
    mimeType: r.mimeType ?? '',
    responseHeaders: r.headers ?? {},
    protocol: r.protocol ?? '',
    remoteAddress: r.remoteIPAddress ?? null,
    fromCache: !!(r.fromDiskCache || r.fromPrefetchCache || r.fromServiceWorker),
  };
}

async function readBody(tabId, rec, e, requestId) {
  if (e.hasPostData && e.postData == null) {
    try {
      const { postData } = await sendOnLiveSession(tabId, 'Network.getRequestPostData', { requestId }, e.sessionId);
      e.postData = postData ?? null;
    } catch { /* not available */ }
  }
  if (e.status === 204) return;
  if (rec.bytes >= rec.opts.maxTotalBytes) {
    rec.left.overTotal += 1;
    e.bodyNote = 'maxTotalBytes';
    return;
  }
  let got = null;
  // Its own session first, then the other one it was seen on, then the page and every child of the tab.
  const sessions = [...new Set([e.sessionId, e.altSession ?? undefined, null, ...netcontrol.childrenOf(tabId).map((c) => c.sessionId)].filter((x) => x !== undefined))];
  for (const sid of sessions) {
    try {
      got = await sendOnLiveSession(tabId, 'Network.getResponseBody', { requestId }, sid);
      break;
    } catch { /* not on this session */ }
  }
  if (!got) {
    // A redirect, a 204, an empty body or a body Chromium no longer holds. Empty bodies are not losses.
    if (Number(e.encodedDataLength) > 0 && e.status !== 204 && !(e.status >= 300 && e.status < 400)) {
      rec.left.bodyUnavailable += 1;
      e.bodyNote = 'unavailable';
    }
    return;
  }
  const body = got?.body ?? '';
  const size = got?.base64Encoded ? Math.floor(body.length * 3 / 4) : byteLength(body);
  if (size > rec.opts.maxBodyBytes) {
    rec.left.bodyTooLarge += 1;
    e.bodyNote = 'maxBodyBytes';
    e.bodySize = size;
    return;
  }
  if (rec.bytes + size > rec.opts.maxTotalBytes) {
    rec.left.overTotal += 1;
    e.bodyNote = 'maxTotalBytes';
    e.bodySize = size;
    return;
  }
  rec.bytes += size;
  e.body = body;
  e.base64 = !!got?.base64Encoded;
  e.bodySize = size;
}

function byteLength(text) {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return String(text).length;
  }
}

/**
 * The recording as a HAR 1.2 document, every body included: text as text, binary as base64
 * (`content.encoding: "base64"`). `budget` (bytes) caps the bodies put into it — the rest are
 * named in the result; null = all.
 */
export async function toHar(tabId, { filter = null, budget = null } = {}) {
  const rec = recordings.get(tabId);
  if (!rec) return null;
  await drain(rec);
  let list = [...rec.entries.values()];
  if (filter) list = list.filter((e) => e.url.includes(filter));
  list.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
  let left = budget;
  let bodiesOmitted = 0;
  const entries = list.map((e) => {
    const duration = e.finishedAt && e.startedAt ? Math.max(0, Math.round((e.finishedAt - e.startedAt) * 1000)) : 0;
    let content = { size: e.bodySize ?? (Number(e.encodedDataLength) || 0), mimeType: e.mimeType ?? '' };
    if (e.body != null) {
      if (left == null || left >= e.bodySize) {
        content = { ...content, text: e.body, ...(e.base64 ? { encoding: 'base64' } : {}) };
        if (left != null) left -= e.bodySize;
      } else {
        bodiesOmitted += 1;
      }
    }
    const headers = (h) => Object.entries(h ?? {}).map(([name, value]) => ({ name, value: String(value) }));
    return {
      startedDateTime: new Date((e.wallTime ?? rec.startedAt / 1000) * 1000).toISOString(),
      time: duration,
      request: {
        method: e.method,
        url: e.url,
        httpVersion: e.protocol ?? '',
        headers: headers(e.requestHeaders),
        queryString: queryArray(e.url),
        cookies: [],
        headersSize: -1,
        bodySize: e.postData != null ? byteLength(e.postData) : 0,
        ...(e.postData != null ? { postData: { mimeType: headerValue(e.requestHeaders, 'content-type') ?? 'text/plain', text: e.postData } } : {}),
      },
      response: {
        status: Number(e.status) || 0,
        statusText: e.statusText ?? e.errorText ?? '',
        httpVersion: e.protocol ?? '',
        headers: headers(e.responseHeaders),
        cookies: [],
        content,
        redirectURL: e.redirectURL ?? headerValue(e.responseHeaders, 'location') ?? '',
        headersSize: -1,
        bodySize: Number(e.encodedDataLength) || -1,
      },
      cache: {},
      timings: { blocked: -1, dns: -1, connect: -1, send: 0, wait: duration, receive: 0, ssl: -1 },
      ...(e.remoteAddress ? { serverIPAddress: e.remoteAddress } : {}),
      _g9: {
        requestId: e.requestId,
        resourceType: e.resourceType,
        failed: !!e.failed,
        ...(e.errorText ? { errorText: e.errorText } : {}),
        ...(e.sessionId ? { child: true } : {}),
        ...(e.bodyNote ? { bodyLeftOut: e.bodyNote } : {}),
      },
    };
  });
  return {
    har: { log: { version: '1.2', creator: { name: 'G9BrowserAgent', version: platform.runtime.version() }, pages: [], entries } },
    summary: { ...summary(rec), ...(filter ? { filter } : {}) },
    bodiesOmitted,
  };
}

function headerValue(headers, name) {
  for (const [k, v] of Object.entries(headers ?? {})) if (k.toLowerCase() === name) return String(v);
  return null;
}

function queryArray(url) {
  try {
    return [...new URL(url).searchParams].map(([name, value]) => ({ name, value }));
  } catch {
    return [];
  }
}
