/**
 * (3.4) `browser_network action:"fetch"`: fetch a URL AS THE PAGE — with the browser's cookies for
 * that URL — and hand the bytes back.
 *
 * Long automation keeps needing a file the page can reach and the agent cannot: a rendered video,
 * an export behind a login, an image the app serves from a signed URL. Clicking a download link is
 * slow and, in the person's browser, gives only a path. This fetches it directly.
 *
 * - It runs in G9BrowserAgent's isolated world (lib/world.js), which the browser created with universal
 *   access: the request carries the browser's cookies for the URL (`credentials:"include"`) and a
 *   cross-origin response is readable — no CORS refusal for the agent's own read. The page's main
 *   world sees nothing; the server sees an ordinary request from this browser.
 * - The bytes come back to the daemon, which runs on the browser's machine for both engines: it
 *   hashes them and, with `savePath`, writes the file there (daemon/router.js finishFiles). Without
 *   `savePath` the agent gets a bounded body (`maxBytes`, 256 KiB by default): text for a textual
 *   content type, else base64.
 * - At most MAX_FETCH_BYTES (40 MiB): a relayed result travels in one WebSocket frame (64 MiB cap,
 *   base64 adds a third).
 *
 * (3.11) The source may be a page ELEMENT instead of a URL — `ref` (from a snapshot) or `selector`:
 * an img/video/audio/source → its currentSrc/src, a/area/link → href, object → data, a <canvas> →
 * its pixels as PNG, an <svg> → its markup, anything else → its CSS background-image (or the one
 * media element inside it). Field reports: generated images on chat apps are blob: URLs, and the
 * page's own <a download> of one sat as a .crdownload in Edge — the download pipeline was the wrong
 * tool for bytes the page already holds. blob: URLs are fetched in G9's isolated world of the
 * element's frame (same frame, same origin: measured to work, engine2-livetest "savebytes"); an
 * <img> whose blob: URL the page already revoked still shows its pixels, which come back re-encoded
 * as PNG (`reencoded:true`, never passed off as the original bytes).
 */

import { inWorld, callInWorld } from '../lib/world.js';
import { evaluate } from '../lib/cdp.js';
import { resolveRef } from '../lib/refs.js';
import { codedError } from '../lib/errcode.js';
import { platform } from '../lib/platform.js';

export const MAX_FETCH_BYTES = 40 * 1024 * 1024;
export const DEFAULT_MAX_BODY = 256 * 1024;

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const MIB = MAX_FETCH_BYTES / 1048576;

/** The page-side fetch, as an expression. Exported for the unit suite. */
export function fetchExpression({ url, method = 'GET', headers = {}, body = null, bodyBase64 = null, timeoutMs = 60_000, maxBytes = MAX_FETCH_BYTES }) {
  return `(async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ${Number(timeoutMs)});
    try {
      const init = { method: ${JSON.stringify(method)}, headers: ${JSON.stringify(headers ?? {})}, credentials: 'include', redirect: 'follow', signal: ctl.signal };
      const b64 = ${JSON.stringify(bodyBase64)};
      if (b64 != null) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); init.body = u; }
      else if (${JSON.stringify(body)} != null) init.body = ${JSON.stringify(body)};
      const res = await fetch(${JSON.stringify(url)}, init);
      const declared = Number(res.headers.get('content-length'));
      if (declared > ${Number(maxBytes)}) {
        ctl.abort();
        return { tooLarge: true, status: res.status, declared };
      }
      const chunks = []; let size = 0;
      if (res.body && ${JSON.stringify(method)} !== 'HEAD') {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > ${Number(maxBytes)}) { ctl.abort(); return { tooLarge: true, status: res.status, declared: size }; }
          chunks.push(value);
        }
      }
      const all = new Uint8Array(size); let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.length; }
      let bin = '';
      for (let i = 0; i < all.length; i += 0x8000) bin += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
      const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
      return { status: res.status, statusText: res.statusText, url: res.url, redirected: res.redirected, headers,
        contentType: res.headers.get('content-type'), size, dataBase64: btoa(bin) };
    } catch (err) {
      return { error: String((err && err.message) || err), aborted: ctl.signal.aborted };
    } finally {
      clearTimeout(timer);
    }
  })()`;
}

/**
 * (3.11) What file an element stands for — run with `this` = the element, in G9's world. → { tag,
 * from, url } for a URL source; { tag, from, dataUrl, width?, height? } for bytes made here (canvas,
 * svg); { tag, error } when there is nothing to fetch. Exported for the unit suite.
 */
export const ELEMENT_SOURCE_FN = `function () {
  const b64 = (bytes) => { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); };
  const one = (el, via) => {
    const tag = String(el.tagName || '').toLowerCase();
    const doc = el.ownerDocument;
    const win = doc.defaultView;
    const at = (from, url) => (url ? { tag, from: via ? via + ' ' + from : from, url: String(url) } : null);
    if (tag === 'canvas') {
      try { return { tag, from: via ? via + ' canvas' : 'canvas', dataUrl: el.toDataURL('image/png'), width: el.width, height: el.height }; }
      catch (e) { return { tag, error: 'tainted', message: String((e && e.message) || e) }; }
    }
    if (tag === 'svg') {
      const xml = new win.XMLSerializer().serializeToString(el);
      return { tag, from: via ? via + ' svg' : 'svg', dataUrl: 'data:image/svg+xml;base64,' + b64(new TextEncoder().encode(xml)) };
    }
    if ((tag === 'img' || tag === 'video' || tag === 'audio') && el.currentSrc) return at('currentSrc', el.currentSrc);
    if (['img', 'video', 'audio', 'source', 'track', 'embed', 'iframe', 'input'].includes(tag) && el.src) return at('src', el.src);
    if (tag === 'video' || tag === 'audio') {
      const s = el.querySelector('source[src]');
      if (s) return at('source src', s.src);
      if (tag === 'video' && el.poster) return at('poster', el.poster);
    }
    if (tag === 'image' && el.href && el.href.baseVal) return at('href', new win.URL(el.href.baseVal, doc.baseURI).href);
    if (['a', 'area', 'link'].includes(tag) && el.href) return at('href', el.href);
    if (tag === 'object' && el.data) return at('data', el.data);
    const bg = win.getComputedStyle(el).backgroundImage || '';
    const m = /url\\(\\s*(['"]?)(.*?)\\1\\s*\\)/.exec(bg);
    if (m && m[2]) return at('background-image', new win.URL(m[2], doc.baseURI).href);
    return null;
  };
  const tag = String(this.tagName || '').toLowerCase();
  const own = one(this, '');
  if (own) return own;
  // A wrapper the snapshot named (a figure, a button around a picture): the ONE media element inside.
  // An svg beside a real image is an icon: svgs count only when nothing else is there.
  const inner = [...this.querySelectorAll('img, canvas, video, audio, svg')];
  const real = inner.filter((e) => String(e.tagName).toLowerCase() !== 'svg');
  const media = real.length ? real : inner;
  if (media.length === 1) {
    const found = one(media[0], 'inner ' + media[0].tagName.toLowerCase());
    if (found) return { ...found, inner: true };
  }
  return { tag, error: media.length > 1 ? 'several' : 'none', count: media.length };
}`;

/**
 * (3.11) The pixels of a loaded <img> (or the one inside the element) as PNG — for an image whose
 * URL can no longer be fetched (a revoked blob: URL). An OffscreenCanvas: nothing enters the DOM.
 */
export const REENCODE_FN = `async function () {
  const img = String(this.tagName || '').toLowerCase() === 'img' ? this : this.querySelector('img');
  if (!img || !img.complete || !img.naturalWidth) return { error: 'not-loaded' };
  const w = img.naturalWidth, h = img.naturalHeight;
  try {
    let bytes;
    if (typeof OffscreenCanvas === 'function') {
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d').drawImage(img, 0, 0);
      bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    } else {
      const c = img.ownerDocument.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0);
      return { dataUrl: c.toDataURL('image/png'), width: w, height: h };
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { dataUrl: 'data:image/png;base64,' + btoa(bin), width: w, height: h };
  } catch (e) {
    return { error: 'tainted', message: String((e && e.message) || e) };
  }
}`;

/** Is this content type text a person (or an agent) can read? */
export function isTextual(contentType) {
  const t = String(contentType ?? '').toLowerCase();
  return /^text\//.test(t) || /json|xml|javascript|ecmascript|csv|yaml|x-www-form-urlencoded|svg/.test(t);
}

/** (3.11) A URL fit for a result: a data: URL is named, not repeated (it can be megabytes). */
export function urlForResult(url) {
  const u = String(url ?? '');
  if (/^data:/i.test(u) && u.length > 100) return `${u.slice(0, Math.min(60, Math.max(5, u.indexOf(',') + 1)))}… (${u.length} chars)`;
  return u;
}

/** (3.11) A base64 data: URL → { contentType, bytesBase64, size }, or null for any other URL. Pure. */
export function decodeDataUrl(url) {
  const m = /^data:([^,]*?)(;base64)?,/i.exec(String(url ?? ''));
  if (!m || !m[2]) return null;
  const bytesBase64 = String(url).slice(m[0].length);
  const pad = bytesBase64.endsWith('==') ? 2 : bytesBase64.endsWith('=') ? 1 : 0;
  return { contentType: m[1] || 'text/plain', bytesBase64, size: Math.max(0, Math.floor(bytesBase64.length * 3 / 4) - pad) };
}

function tooLargeMessage(what, size) {
  return `action:"fetch": ${what} is ${size} bytes, more than the ${MIB} MiB one fetch may carry (the bytes travel in one message). ` +
    'For a bigger file on an http(s) URL fetch it in parts (headers:{"Range":"bytes=0-41943039"}, then the next range) or use the download pipeline (watch_downloads, then click its link).';
}

/** (3.11) The element a fetch names: → { backendNodeId?, sessionId, selector?, ref?, label }. */
async function elementFor(tabId, { ref, selector, pageUrl }) {
  if (ref != null && ref !== '') {
    const node = await resolveRef(tabId, String(ref), pageUrl);
    return { backendNodeId: node.backendNodeId, sessionId: node.sessionId ?? null, label: `ref ${ref}`, ref: String(ref) };
  }
  return { selector: String(selector), sessionId: null, label: `selector ${JSON.stringify(String(selector))}` };
}

/**
 * Run a page function with `this` = the element, in G9's world. A selector is queried THERE on every
 * call, never through DOM node ids: any other DOM.getDocument on the tab renumbers them, and a
 * selector once resolved to the wrong element that way (engine2-livetest, a revoked <img> read as an
 * <input>).
 */
async function onElement(tabId, node, fnDecl) {
  if (node.backendNodeId != null) return callInWorld(tabId, node.backendNodeId, fnDecl, [], node.sessionId);
  const found = await inWorld(tabId, `(() => {
    let els;
    try { els = document.querySelectorAll(${JSON.stringify(node.selector)}); } catch (e) { return { __invalid: String((e && e.message) || e) }; }
    if (els.length !== 1) return { __count: els.length };
    return (${fnDecl}).call(els[0]);
  })()`, { awaitPromise: true });
  if (found?.__invalid) throw codedError('bad_argument', `action:"fetch": ${JSON.stringify(node.selector)} is not a valid CSS selector: ${found.__invalid}`);
  if (found?.__count === 0) {
    throw codedError('not_found', `action:"fetch": no element matches selector ${JSON.stringify(node.selector)} in the top document (an element inside a cross-origin frame needs a ref from browser_snapshot). Nothing was fetched.`);
  }
  if (found?.__count > 1) {
    throw codedError('ambiguous', `action:"fetch": selector ${JSON.stringify(node.selector)} matched ${found.__count} elements; pass a stricter selector (e.g. :nth-of-type) or a ref from browser_snapshot. Nothing was fetched.`);
  }
  return found;
}

function sourceError(found, label) {
  if (found?.error === 'tainted') {
    return new Error(`action:"fetch": the ${found.tag} (${label}) holds cross-origin pixels the browser will not export (${found.message}). Fetch the image itself (its ref, or its URL) or take browser_screenshot area:"element".`);
  }
  if (found?.error === 'several') {
    return codedError('ambiguous', `action:"fetch": the ${found.tag} (${label}) contains ${found.count} images/media; name the one you want (its ref from browser_snapshot). Nothing was fetched.`);
  }
  return codedError('not_found', `action:"fetch": the ${found?.tag ?? 'element'} (${label}) has no file to fetch: no src/currentSrc/href/data, not a canvas or svg, no CSS background-image, no single image inside. Pass the img/video/canvas/a element itself, or its url.`);
}

/** Bytes made in the page (canvas, svg, re-encoded pixels) → the engine's fetch answer. */
function inlineAnswer(dataUrl, extra, opts) {
  const decoded = decodeDataUrl(dataUrl);
  if (!decoded) throw new Error('action:"fetch": the page returned no bytes for the element.');
  if (decoded.size > MAX_FETCH_BYTES) throw new Error(tooLargeMessage('the element\'s image', decoded.size));
  return {
    url: null,
    status: 200,
    ok: true,
    contentType: decoded.contentType,
    size: decoded.size,
    headers: {},
    bytesBase64: decoded.bytesBase64,
    ...extra,
    ...(opts.savePath ? { savePath: String(opts.savePath) } : {}),
    maxBytes: Math.max(0, Math.min(MAX_FETCH_BYTES, opts.maxBytes != null ? Number(opts.maxBytes) : DEFAULT_MAX_BODY)),
  };
}

/**
 * Fetch `url` — or the file of the element `ref`/`selector` names — as the page. The engine's
 * answer carries the whole body as `bytesBase64` (daemon-only: the daemon hashes it, writes
 * `savePath`, and replaces it with the bounded body the agent sees — see daemon/router.js).
 * → { url, finalUrl, status, statusText, contentType, size, headers, bytesBase64, source?,
 *   reencoded?, savePath?, maxBytes }
 */
export async function fetchResource(tabId, opts = {}) {
  let url = String(opts.url ?? '').trim();
  const byElement = (opts.ref != null && opts.ref !== '') || (opts.selector != null && opts.selector !== '');
  if (url && byElement) throw codedError('bad_argument', 'action:"fetch" takes a url OR an element (ref / selector), not both.');
  if (!url && !byElement) throw new Error('action:"fetch" needs a url (http(s), blob: or data:), or the ref/selector of the element whose file you want (img, video, audio, a, canvas, svg, a background image).');

  let node = null;
  let source = null;
  if (byElement) {
    node = await elementFor(tabId, opts);
    const found = await onElement(tabId, node, ELEMENT_SOURCE_FN);
    if (!found || found.error) throw sourceError(found, node.label);
    source = {
      ...(node.ref ? { ref: node.ref } : { selector: node.selector }),
      tag: found.tag,
      from: found.from,
      ...(found.url ? { url: urlForResult(found.url) } : {}),
      ...(found.width != null ? { width: found.width, height: found.height } : {}),
    };
    if (found.dataUrl) return inlineAnswer(found.dataUrl, { source }, opts);
    url = found.url;
  }

  let parsed;
  try {
    parsed = new URL(url, opts.pageUrl || undefined);
  } catch {
    throw new Error(`action:"fetch": ${JSON.stringify(urlForResult(url))} is not a URL.`);
  }
  if (!/^(https?|data|blob):$/.test(parsed.protocol)) throw new Error(`action:"fetch" fetches http(s), data: and blob: URLs only (got ${parsed.protocol}${source ? ` from the ${source.tag}'s ${source.from}` : ''}).`);
  const method = String(opts.method ?? 'GET').toUpperCase();
  if (!METHODS.has(method)) throw new Error(`action:"fetch": unknown method ${JSON.stringify(opts.method)}.`);
  const timeoutMs = Math.max(1_000, Math.min(2 * 60 * 60_000, Number(opts.timeoutMs) || 60_000));
  const headers = opts.headers && typeof opts.headers === 'object' && !Array.isArray(opts.headers) ? opts.headers : {};
  const body = opts.body == null ? null : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  const shown = urlForResult(parsed.href);

  // A data: URL needs no request: its bytes are in the URL.
  const inline = parsed.protocol === 'data:' && method === 'GET' ? decodeDataUrl(parsed.href) : null;
  if (inline) {
    if (inline.size > MAX_FETCH_BYTES) throw new Error(tooLargeMessage(shown, inline.size));
    return inlineAnswer(parsed.href, { url: shown, finalUrl: shown, ...(source ? { source } : {}) }, opts);
  }

  const expression = fetchExpression({ url: parsed.href, method, headers, body, bodyBase64: opts.bodyBase64 ?? null, timeoutMs });
  // In the frame of the element when there is one: a blob: URL belongs to the document that made it.
  let res = await inWorld(tabId, expression, { timeoutMs: timeoutMs + 5_000, idempotent: false, sessionId: node?.sessionId ?? null });
  let via = null;
  // (3.5) A blob: URL lives in the page's blob registry; when G9's world cannot read it, the page's
  // own world can (the agent asked for that file, as with browser_console evaluate). Said in `via`.
  // (3.11) Not at stealth (§4.8: evaluation only through isolated worlds there), and not for an
  // element's source — its frame's own isolated world already asked.
  const stealth = platform.settings?.stealthFor?.(tabId) === 'stealth';
  if (parsed.protocol === 'blob:' && res?.error && !stealth && !node) {
    res = await evaluate(tabId, expression, { timeoutMs: timeoutMs + 5_000 }).catch((err) => ({ error: String(err?.message ?? err) }));
    via = 'page';
  }
  // (3.11) An <img> whose URL cannot be fetched any more (a revoked blob: URL) still shows its
  // pixels: they come back as PNG, said plainly — not the original file's bytes.
  if (res?.error && node && (source?.tag === 'img' || /\bimg\b/.test(source?.from ?? ''))) {
    const pixels = await onElement(tabId, node, REENCODE_FN).catch(() => null);
    if (pixels?.dataUrl) {
      return inlineAnswer(pixels.dataUrl, {
        source: { ...source, width: pixels.width, height: pixels.height },
        reencoded: true,
        reencodedNote: `The image's URL could not be fetched (${res.error}${parsed.protocol === 'blob:' ? '; the page probably revoked its blob: URL' : ''}). These are its decoded pixels as PNG, not the original file's bytes.`,
      }, opts);
    }
  }
  if (!res) throw new Error('action:"fetch": the page returned nothing (it may have navigated mid-fetch).');
  if (res.error) {
    const blobHint = parsed.protocol === 'blob:'
      ? ' A blob: URL works only on the tab (and frame) that made it, until the page revokes it; pass the ref/selector of the element that shows it (an <img> still gives its pixels), or a MediaSource video cannot be fetched at all.'
      : '';
    throw new Error(`action:"fetch" of ${shown} failed: ${res.aborted ? `no complete answer within ${Math.round(timeoutMs / 1000)} s` : res.error}.${blobHint}`);
  }
  if (res.tooLarge) throw new Error(tooLargeMessage(`${shown} (HTTP ${res.status})`, res.declared));
  return {
    url: shown,
    finalUrl: urlForResult(res.url),
    ...(res.redirected ? { redirected: true } : {}),
    status: res.status,
    statusText: res.statusText,
    ok: res.status >= 200 && res.status < 400,
    contentType: res.contentType ?? null,
    size: res.size,
    headers: res.headers,
    bytesBase64: res.dataBase64,
    ...(source ? { source } : {}),
    ...(via ? { via, viaNote: 'A blob: URL the page created was read in the page’s own world.' } : {}),
    ...(opts.savePath ? { savePath: String(opts.savePath) } : {}),
    maxBytes: Math.max(0, Math.min(MAX_FETCH_BYTES, opts.maxBytes != null ? Number(opts.maxBytes) : DEFAULT_MAX_BODY)),
  };
}
