/**
 * Screenshots.
 *
 * The agent should reach for these only when the accessibility snapshot is
 * insufficient — canvas rendering, visual regressions, layout questions, or a
 * custom widget with no ARIA. Images are expensive in context; the tool caps
 * dimensions and defaults to JPEG for that reason.
 *
 * ## A screenshot must not do things a person would not
 *
 * A viewport capture is invisible to the page. Two things the other areas used
 * to do are not (live round 2, the page's own listeners, 50/50 runs):
 *
 * - `captureBeyondViewport: true` makes Chromium RESIZE the frame's viewport
 *   for the capture: the page got 1–2 `resize` events, and in 27 of 50 runs
 *   saw a transient innerWidth × innerHeight of 1 × 1.
 * - the element path called `scrollIntoView` — a programmatic scroll no wheel
 *   produced, which docs/HUMANIZE.md rules out at the human levels — and left the
 *   page scrolled there (0 → 656 → 1411 → 656), changing what the next action
 *   saw.
 *
 * So at the human and stealth input levels (lib/humanize.js levelFor, which
 * includes the tab's stealth floor) an element is brought into view the way
 * the interaction tools reach one — with the wheel (interact.js
 * bringIntoView) — and captured with a viewport clip; a full page that does
 * not fit the viewport is refused at stealth and captured with a note at
 * human. Level `off` keeps v1's behaviour exactly, and its result says what
 * the page saw.
 */

import { send } from '../lib/cdp.js';
import { resolveRef } from '../lib/refs.js';
import { callInWorld, inWorld } from '../lib/world.js';
import { platform } from '../lib/platform.js';
import { position as pointerPosition } from '../lib/pointer.js';
import { levelFor, callTimeLeft } from '../lib/humanize.js';
import { bringIntoView } from './interact.js';
import { realWindowState } from './tabs.js';

/**
 * Where G9BrowserAgent's pointer is on this tab, for the result. The cursor is never drawn
 * in the page (decision D9), so a viewer that wants to show it draws it from
 * this. Null when nothing has moved the pointer on this tab yet.
 */
async function pointerFor(tabId) {
  try {
    return (await pointerPosition(tabId)) ?? null;
  } catch {
    return null;
  }
}

/** Longest edge of the returned image. Oversized captures are scaled, not cut. */
const MAX_DIMENSION = 2000;
const MAX_CAPTURE_HEIGHT = 8000;

/**
 * Fit a region inside the image budget by scaling.
 *
 * This used to clamp width and height instead, which silently *cropped*.
 * A full-page shot is usually taken to find content that runs off the side of
 * the page — cropping to 2000px removed exactly the evidence being looked for,
 * and nothing in the result said so.
 */
function fit(width, height) {
  return Math.min(1, MAX_DIMENSION / width, MAX_CAPTURE_HEIGHT / height);
}

/**
 * Capture, retrying once if the command STALLS rather than fails.
 *
 * `Page.captureScreenshot` intermittently never returns: the browser accepts
 * the command and no answer ever comes. It is a compositor stall, most visible
 * headless but not exclusive to it, and it is not deterministic — the same page
 * captures fine on the next attempt. Before `cdp.send()` had a timeout this
 * consumed the whole 60s tool budget and then blamed a JavaScript dialog.
 *
 * One retry, only for a stall, and the result SAYS when it happened. Retrying
 * quietly would turn a browser problem into a mystery about why screenshots are
 * sometimes slow; retrying at all is worth it because the alternative is losing
 * evidence the user asked for to a transient fault.
 */
/** A capture slower than this gets the same explanation as a stalled one (a 36 s capture had none). */
const SLOW_CAPTURE_MS = 10_000;

/** (3.4) What a capture attempt leaves for the call to answer with (the answer travels too). */
const CAPTURE_RESERVE_MS = 3_000;
/** (3.4) An attempt shorter than this is not worth starting: it would only report a stall. */
const MIN_ATTEMPT_MS = 2_000;

/**
 * (3.4, EXT-04) The two attempts are budgeted from the time the CALL has left (`callTimeLeft`, the
 * daemon's deadline), not a fixed 45 s each: two full attempts (90 s) could outlast a call whose
 * deadline was nearer, and the answer — the cause of the stall — was then lost to the call's own
 * timeout. The first attempt gets at most half of what is left, the second the rest less a reserve;
 * when too little is left for a second one, the stall is reported with its cause instead.
 */
export function captureBudgets(left, slowMs = 45_000) {
  if (left == null) return { first: slowMs, second: slowMs };
  const usable = Math.max(0, left - CAPTURE_RESERVE_MS);
  const first = Math.max(MIN_ATTEMPT_MS, Math.min(slowMs, Math.floor(usable / 2)));
  return { first, second: Math.min(slowMs, usable - first) };
}

async function captureWithRetry(tabId, params) {
  // A launched HEADLESS engine's tab behind a page-opened tab renders a frame at a time — its
  // screenshots took 24–46 s (P8 matrix, round 3). It is brought to the front first; the extension
  // never rearranges a person's tabs (platform.tabs.ensureFront is a no-op there).
  await platform.tabs.ensureFront?.(tabId)?.catch?.(() => null);
  const budget = captureBudgets(callTimeLeft(tabId));
  const started = Date.now();
  try {
    const result = await send(tabId, 'Page.captureScreenshot', params, { timeoutMs: budget.first });
    const ms = Date.now() - started;
    if (ms < SLOW_CAPTURE_MS) return { ...result, stalled: false };
    return { ...result, stalled: false, slowMs: ms, why: await stallContext(tabId) };
  } catch (err) {
    if (!/did not return after/.test(String(err?.message ?? err))) throw err;
    const why = await stallContext(tabId);
    const left = callTimeLeft(tabId);
    const second = left == null ? budget.second : Math.min(budget.second, left - CAPTURE_RESERVE_MS);
    if (!(second >= MIN_ATTEMPT_MS)) {
      throw stuckError(
        `The screenshot did not arrive within ${Math.round(budget.first / 1000)} s and too little of this call's time is left ` +
          'for a second attempt.',
        why, await (why ? null : frameRate(tabId)),
      );
    }
    try {
      const result = await send(tabId, 'Page.captureScreenshot', params, { timeoutMs: second });
      return { ...result, stalled: true, why };
    } catch (again) {
      if (!/did not return after/.test(String(again?.message ?? again))) throw again;
      throw stuckError(
        `The screenshot did not arrive in either attempt (${Math.round(budget.first / 1000)} s, then ${Math.round(second / 1000)} s).`,
        why, await (why ? null : frameRate(tabId)),
      );
    }
  }
}

/**
 * (3.11) A capture that never arrived. With a cause the page or its window names (`why`: hidden,
 * minimized, behind another tab) that cause is the answer, and nothing about the browser is claimed.
 * Without one the page is visible and in front, and the error carries code `capture_stuck`: the daemon
 * counts these per ENGINE (daemon/capture-health.js) — a field report had one shared launched engine
 * fail every tab's capture for hours while requestAnimationFrame ran at ~43 fps in those very tabs. The
 * old text said "The page renders no frames", which nobody had measured; `fps` is the measurement.
 */
function stuckError(lead, why, fps) {
  if (why) return new Error(`${lead} ${why} Nothing was captured.`);
  const measured = fps == null
    ? 'The page did not answer a frame-rate check either (requestAnimationFrame, 1 s), so the page itself may be hung.'
    : fps > 0
      ? `requestAnimationFrame ran at about ${fps} frames per second in the page meanwhile, so the page renders and only the browser's frame capture does not answer — a browser-side (compositor/GPU) problem, not this page's.`
      : 'requestAnimationFrame ran no frame in 1 s: the page produces no frames although it reports it is visible and in front.';
  const err = new Error(`${lead} The page reports it is visible, its tab is in front and its window is not minimized. ${measured} Nothing was captured.`);
  err.errorCode = 'capture_stuck';
  err.frameRate = fps;
  return err;
}

/**
 * (3.11) Frames per second the page runs requestAnimationFrame at, counted over 1 s in G9BrowserAgent's
 * isolated world (nothing in the page's own world); null when the page did not answer in 3 s.
 */
async function frameRate(tabId) {
  const n = await inWorld(
    tabId,
    'new Promise((done) => { let n = 0; const t0 = performance.now(); const tick = () => { n += 1; if (performance.now() - t0 < 1000) requestAnimationFrame(tick); else done(n); }; requestAnimationFrame(tick); setTimeout(() => done(n), 1500); })',
    { timeoutMs: 3_000 },
  ).catch(() => null);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Why a capture may have stalled, when the page or its window can say.
 *
 * "A random compositor stall" was the only explanation offered, and it was
 * wrong in the cases the P8 matrix measured (round 2): a launched tab that was
 * not the one in front of its window, and a minimized headed window, render ~1
 * frame per 1.5 s — the first capture there stalled 45 s every time. A page
 * that renders no frames cannot be captured quickly; that is the cause to name.
 */
async function stallContext(tabId) {
  const state = await inWorld(tabId, 'document.visibilityState', { timeoutMs: 5000 }).catch(() => null);
  if (state === 'hidden') {
    return 'The page is HIDDEN (document.visibilityState="hidden"): a background tab or a minimized or covered window renders no frames, which is the usual cause.';
  }
  // The REAL window first: a minimized launched window reports a "visible" page, and its tab is in
  // front of it — only the window says why nothing renders (P8 matrix, round 3: this used to be
  // explained as a compositor stall, 2/3).
  if ((await realWindowState(tabId)) === 'minimized') {
    return 'Its window is minimized, and a minimized window renders almost no frames — the usual cause. Restore the window (and keep it on screen).';
  }
  // `active` is "in front of its real window" on both engines (platform-cdp isActive).
  const tab = await platform.tabs.get(tabId).catch(() => null);
  if (tab && tab.active === false) {
    return 'This tab is not the one in front of its window (another tab — one the page opened, for example — is in front of it), and a tab behind another is rendered only a frame at a time — the usual cause. Focus it (browser_tabs action:"focus"), or close the tab in front.';
  }
  return null;
}

const stallNote = (capture) => {
  if (capture.stalled) {
    return {
      note: 'The first capture attempt stalled and was retried; the image below is from the successful retry. ' +
        (capture.why ?? 'The page reports it is visible, its tab is in front and its window is not minimized, so this looks like a browser-side compositor stall, not a page problem.'),
    };
  }
  if (capture.slowMs) {
    return {
      note: `The capture took ${Math.round(capture.slowMs / 1000)} s. ` +
        (capture.why ?? 'The page reports it is visible, its tab is in front and its window is not minimized, so the browser itself was slow to render.'),
    };
  }
  return {};
};

const RESIZE_NOTE =
  'The page saw this capture: a capture beyond the viewport makes the browser resize the page\'s viewport for it ' +
  '(resize events, briefly as small as 1×1), and the page\'s own resize listeners run.';

/** Level `off`: v1's element capture, exactly (scrollIntoView + a clip beyond the viewport). */
async function elementCaptureOff(tabId, node, { format, quality }) {
  // Scroll into view and measure in ONE page call, in PAGE coordinates.
  //
  // The obvious approach — DOM.getBoxModel — returns viewport coordinates,
  // while Page.captureScreenshot's clip is in page coordinates. They agree
  // only at scroll offset zero, so this silently captured the wrong region on
  // any scrolled page and returned a plausible-looking blank image rather
  // than an error. It showed up on a horizontally scrolled page: the button
  // was at viewport x=1422, page x=2691, and the capture took x=1422.
  const rect = await callInWorld(
    tabId,
    node.backendNodeId,
    `function () {
       this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
       const r = this.getBoundingClientRect();
       return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
     }`,
    [],
    node.sessionId ?? null,
  );
  if (!(rect?.width > 0) || !(rect?.height > 0)) {
    throw new Error('Element has no visible area to capture.');
  }

  const scale = fit(rect.width, rect.height);
  const capture = await captureWithRetry(tabId, {
    format,
    quality,
    captureBeyondViewport: true,
    clip: {
      x: Math.max(0, rect.x),
      y: Math.max(0, rect.y),
      width: rect.width,
      height: rect.height,
      scale,
    },
  });
  return {
    size: { width: Math.round(rect.width), height: Math.round(rect.height) },
    scale,
    capture,
    pageSaw: 'At input level off the element was scrolled into view programmatically (scrollIntoView) and the page was left scrolled there. ' + RESIZE_NOTE,
  };
}

/**
 * Human levels: the element is reached with the wheel, then captured with a
 * clip INSIDE the viewport (no captureBeyondViewport, so no resize). An element
 * larger than the viewport is captured as far as it shows, and the result
 * says so.
 */
async function elementCaptureHuman(tabId, reached, { format, quality }) {
  const box = reached.box;
  const vp = reached.viewport;
  if (!box || !(box.width > 0) || !(box.height > 0)) throw new Error('Element has no visible area to capture.');
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(vp.width, box.x + box.width);
  const y1 = Math.min(vp.height, box.y + box.height);
  if (x1 - x0 < 1 || y1 - y0 < 1) throw new Error('The element could not be brought on screen to capture it.');
  // The clip is in PAGE coordinates (see elementCaptureOff): the viewport box
  // plus where the visual viewport sits in the page.
  const metrics = await send(tabId, 'Page.getLayoutMetrics').catch(() => null);
  const vv = metrics?.cssVisualViewport ?? {};
  const pageX = Number(vv.pageX) || 0;
  const pageY = Number(vv.pageY) || 0;
  const width = x1 - x0;
  const height = y1 - y0;
  const scale = fit(width, height);
  const capture = await captureWithRetry(tabId, {
    format,
    quality,
    clip: { x: x0 + pageX, y: y0 + pageY, width, height, scale },
  });
  const cropped = width + 0.5 < box.width || height + 0.5 < box.height;
  return {
    size: { width: Math.round(width), height: Math.round(height) },
    scale,
    capture,
    ...(cropped
      ? {
          cropped: {
            element: { width: Math.round(box.width), height: Math.round(box.height) },
            note: `The element (${Math.round(box.width)}×${Math.round(box.height)}) is larger than the part of it on screen; ` +
              `the ${Math.round(width)}×${Math.round(height)} on screen was captured. Capturing beyond the viewport would ` +
              'resize the page\'s viewport, which the page can see.',
          },
        }
      : {}),
  };
}

export async function screenshot(tabId, opts = {}) {
  const { area = 'viewport', ref, format = 'jpeg', quality = 70, url } = opts;

  // (3.14) A PDF from Chrome's own print engine — the page's fonts, shaping (Persian, right-to-left), print CSS.
  if (format === 'pdf') return printPdf(tabId, opts.pdf ?? {});

  if (area === 'element') {
    if (!ref) throw new Error('area:"element" needs a ref from browser_snapshot.');
    const node = await resolveRef(tabId, ref, url);
    const reached = await bringIntoView(tabId, node, opts);
    const shot = reached.level === 'off'
      ? await elementCaptureOff(tabId, node, { format, quality })
      : await elementCaptureHuman(tabId, reached, { format, quality });
    return {
      format,
      area,
      element: node.name,
      size: shot.size,
      scale: shot.scale,
      ...(shot.cropped ? { cropped: shot.cropped } : {}),
      ...(reached.scroll && reached.scroll.via !== 'none' ? { scrolled: reached.scroll } : {}),
      ...(shot.pageSaw ? { pageSaw: shot.pageSaw } : {}),
      ...(reached.note ? { reachNote: reached.note } : {}),
      ...(reached.humanize ? { humanize: reached.humanize } : {}),
      ...stallNote(shot.capture),
      pointer: await pointerFor(tabId),
      dataBase64: shot.capture.data,
    };
  }

  if (area === 'fullpage') {
    const metrics = await send(tabId, 'Page.getLayoutMetrics');
    const content = metrics.cssContentSize ?? metrics.contentSize;
    if (!(content?.width > 0) || !(content?.height > 0)) {
      throw new Error('Could not measure the page for a full-page capture — try area:"viewport".');
    }
    const view = metrics.cssVisualViewport ?? metrics.cssLayoutViewport ?? {};
    const fits = content.width <= Math.ceil(Number(view.clientWidth) || 0) && content.height <= Math.ceil(Number(view.clientHeight) || 0);
    const hz = await levelFor(tabId, opts);
    if (fits) {
      // The whole page is already on screen: a viewport capture is the full page, and the page sees nothing.
      const capture = await captureWithRetry(tabId, { format, quality });
      return { format, area, size: content, scale: 1, note: 'The whole page fits in the viewport, so it was captured without resizing anything.', ...stallNote(capture), pointer: await pointerFor(tabId), dataBase64: capture.data };
    }
    if (hz.level === 'stealth') {
      throw new Error(
        `A full-page capture of this page (${Math.round(content.width)}×${Math.round(content.height)}, larger than the ` +
          `${Math.round(Number(view.clientWidth) || 0)}×${Math.round(Number(view.clientHeight) || 0)} viewport) makes the browser ` +
          'resize the page\'s viewport for the capture — the page sees resize events, once as small as 1×1 — and at the ' +
          'stealth level G9BrowserAgent does nothing a page could see that a person would not. Nothing was captured. Take area:"viewport" ' +
          'shots, scrolling between them (browser_interact action:"scroll"), or capture an element (area:"element").',
      );
    }
    const scale = fit(content.width, content.height);
    const capture = await captureWithRetry(tabId, {
      format,
      quality,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: content.width, height: content.height, scale },
    });
    return { format, area, size: content, scale, pageSaw: RESIZE_NOTE, ...stallNote(capture), pointer: await pointerFor(tabId), dataBase64: capture.data };
  }

  const capture = await captureWithRetry(tabId, { format, quality });
  return { format, area: 'viewport', ...stallNote(capture), pointer: await pointerFor(tabId), dataBase64: capture.data };
}

/**
 * (3.4) A small picture of the capture: what a `savePath` screenshot shows inline instead of the full
 * image. First choice, a second capture of the viewport as a scaled JPEG (quality 50 — a few KB; a clip
 * inside the viewport, so nothing is resized and the page sees nothing), budgeted from the call's time
 * left: a background tab in the person's browser renders slowly and each capture there can take
 * seconds. When there is no time for it, or it fails, the captured image itself is scaled down
 * (`platform.image`, a PNG — larger, but no second capture). → { width, height, format, dataBase64, via }
 */
export async function viewportThumbnail(tabId, width = 320, captured = null) {
  const target = Math.max(16, Number(width) || 320);
  const left = callTimeLeft(tabId);
  const budget = left == null ? 20_000 : Math.min(20_000, left - CAPTURE_RESERVE_MS - 2_000);
  if (budget >= MIN_ATTEMPT_MS) {
    try {
      const metrics = await send(tabId, 'Page.getLayoutMetrics', {}, { timeoutMs: Math.min(5_000, budget) });
      const view = metrics.cssVisualViewport ?? metrics.cssLayoutViewport ?? {};
      const w = Math.max(1, Number(view.clientWidth) || 800);
      const h = Math.max(1, Number(view.clientHeight) || 600);
      const scale = Math.min(1, target / w);
      const shot = await send(tabId, 'Page.captureScreenshot', {
        format: 'jpeg',
        quality: 50,
        clip: { x: Number(view.pageX) || 0, y: Number(view.pageY) || 0, width: w, height: h, scale },
      }, { timeoutMs: budget });
      return { width: Math.round(w * scale), height: Math.round(h * scale), format: 'jpeg', dataBase64: shot.data, via: 'capture' };
    } catch (err) {
      if (!captured) throw err;
    }
  }
  if (!captured?.dataBase64) throw new Error('no time left for a thumbnail capture');
  const mime = captured.format === 'png' ? 'image/png' : 'image/jpeg';
  const small = await platform.image.decode(captured.dataBase64, mime, { fit: Math.min(target, 200) });
  const png = await platform.image.encodePng(small);
  return { width: small.width, height: small.height, format: 'png', dataBase64: png, via: 'scaled' };
}

// ------------------------------------------------------------------ PDF (3.14)

/** Paper sizes in inches (width x height, portrait). */
export const PAPER = {
  A3: [11.69, 16.54], A4: [8.27, 11.69], A5: [5.83, 8.27], Letter: [8.5, 11], Legal: [8.5, 14], Tabloid: [11, 17],
};

/** A length for printToPDF, in inches: a number is inches; "210mm", "21cm", "8.5in", "96px" are converted. */
export function inches(value, name) {
  if (value == null) return undefined;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|px)?\s*$/i.exec(String(value));
  if (!m) throw new Error(`pdf.${name} "${value}" is not a length: a number of inches, or "210mm", "2cm", "0.5in", "96px".`);
  const n = Number(m[1]);
  switch ((m[2] ?? 'in').toLowerCase()) {
    case 'mm': return n / 25.4;
    case 'cm': return n / 2.54;
    case 'px': return n / 96;
    default: return n;
  }
}

/** The Page.printToPDF parameters for `pdf` options. Pure; throws on a bad value. */
export function pdfParams(pdf = {}) {
  const out = { transferMode: 'ReturnAsStream' };
  if (pdf.paper != null) {
    const key = Object.keys(PAPER).find((k) => k.toLowerCase() === String(pdf.paper).toLowerCase());
    if (!key) throw new Error(`pdf.paper "${pdf.paper}" is not one of ${Object.keys(PAPER).join(', ')}; or give width and height.`);
    [out.paperWidth, out.paperHeight] = PAPER[key];
  }
  const w = inches(pdf.width, 'width');
  const h = inches(pdf.height, 'height');
  if (w != null) out.paperWidth = w;
  if (h != null) out.paperHeight = h;
  const margin = pdf.margin;
  if (margin != null) {
    const sides = typeof margin === 'object' ? margin : { top: margin, right: margin, bottom: margin, left: margin };
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const v = inches(sides[side], `margin.${side}`);
      if (v != null) out[`margin${side[0].toUpperCase()}${side.slice(1)}`] = v;
    }
  }
  if (pdf.landscape != null) out.landscape = !!pdf.landscape;
  if (pdf.printBackground != null) out.printBackground = !!pdf.printBackground;
  if (pdf.preferCSSPageSize != null) out.preferCSSPageSize = !!pdf.preferCSSPageSize;
  if (pdf.scale != null) {
    const scale = Number(pdf.scale);
    if (!(scale >= 0.1 && scale <= 2)) throw new Error('pdf.scale must be between 0.1 and 2.');
    out.scale = scale;
  }
  if (pdf.pageRanges != null) {
    const ranges = String(pdf.pageRanges).trim();
    if (ranges && !/^\d+(-\d*)?(\s*,\s*\d+(-\d*)?)*$/.test(ranges)) throw new Error(`pdf.pageRanges "${pdf.pageRanges}" is not like "1-3, 5".`);
    if (ranges) out.pageRanges = ranges;
  }
  if (pdf.headerTemplate != null || pdf.footerTemplate != null) {
    out.displayHeaderFooter = true;
    // An empty template prints nothing there (Chrome's default would print the date and the title).
    out.headerTemplate = String(pdf.headerTemplate ?? '<span></span>');
    out.footerTemplate = String(pdf.footerTemplate ?? '<span></span>');
  }
  if (pdf.tagged != null) out.generateTaggedPDF = !!pdf.tagged;
  if (pdf.outline != null) out.generateDocumentOutline = !!pdf.outline;
  return out;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Pages in a PDF: its /Type /Page objects (not /Pages). Approximate for compressed object streams. */
export function countPdfPages(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length || null;
}

/**
 * Print the tab to PDF with Chrome's own engine (Page.printToPDF), streamed. Its web fonts are awaited first
 * (document.fonts.ready, ≤ 10 s): a report printed before its Persian font arrived comes out in a fallback font
 * whose shaping is not the one the page was designed with. → { format:'pdf', mime, bytes, pages, dataBase64 }
 */
async function printPdf(tabId, pdf) {
  const params = pdfParams(pdf);
  let fonts = 'ready';
  if (pdf.waitForFonts !== false) {
    fonts = await inWorld(tabId, 'Promise.race([document.fonts.ready.then(() => "ready"), new Promise((r) => setTimeout(() => r("timeout"), 10000))])', { timeoutMs: 15_000 })
      .catch(() => 'unknown');
  }
  let printed;
  try {
    printed = await send(tabId, 'Page.printToPDF', params, { timeoutMs: 90_000 });
  } catch (err) {
    const msg = String(err?.message ?? err);
    if (/not (implemented|supported)|PrintToPDF is not/i.test(msg)) {
      throw new Error(`This browser cannot print to PDF here (${msg}): Chrome prints only in a launched (headless) engine. Open the page with browser_tabs action:"open" (a launched engine) and print there.`);
    }
    throw err;
  }
  const chunks = [];
  let total = 0;
  if (printed?.stream) {
    try {
      for (;;) {
        const part = await send(tabId, 'IO.read', { handle: printed.stream, size: 1 << 20 });
        const bytes = part.base64Encoded ? base64ToBytes(part.data ?? '') : new TextEncoder().encode(part.data ?? '');
        chunks.push(bytes);
        total += bytes.length;
        if (part.eof) break;
      }
    } finally {
      await send(tabId, 'IO.close', { handle: printed.stream }).catch(() => {});
    }
  } else if (printed?.data) {
    const bytes = base64ToBytes(printed.data);
    chunks.push(bytes);
    total = bytes.length;
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  if (!total || String.fromCharCode(...all.subarray(0, 5)) !== '%PDF-') throw new Error('Page.printToPDF returned no PDF.');
  return {
    format: 'pdf',
    mime: 'application/pdf',
    bytes: total,
    pages: countPdfPages(all),
    ...(fonts !== 'ready' ? { fontsNote: `document.fonts.ready: ${fonts} — a web font may not have been loaded when it printed.` } : {}),
    dataBase64: bytesToBase64(all),
  };
}
