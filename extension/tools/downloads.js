/**
 * Did the file actually download, and was there anything in it?
 *
 * ## Why the network assertion was not enough
 *
 * Until v1.7.14 the only way to check an export was to assert on the response
 * to `GET /api/report/excel`. That proves the SERVER answered. It does not prove
 * the browser accepted the download, that the filename was what the user asked
 * for, or that the body was not zero bytes — and "the export button produces an
 * empty file" is a real defect that a 200 response reports as success.
 *
 * ## Why this is on the platform now (EXT-02)
 *
 * v1 watched downloads with `Browser.setDownloadBehavior` through the page's
 * debugger session. The extension can never reach the Browser domain — the
 * real-Edge audit answered "'Browser.setDownloadBehavior' wasn't found" — so in
 * the extension the feature never worked at all. v2 splits it by engine:
 *
 * - **Engine 1** uses `chrome.downloads`. A DownloadItem carries no tab id, so
 *   attribution is inferred and LABELLED: 'exact' when the URL is a request that
 *   tab was seen making, 'probable' by referrer/origin or single watched tab.
 *   File facts are the browser's own record (exists, size) — no content access.
 * - **Engine 2** calls `Browser.setDownloadBehavior` on the BROWSER session of
 *   the launched engine, where it is allowed, and attributes by frame id —
 *   exact. File facts come from disk through the daemon: size, sha256, the
 *   first bytes, a sniffed type.
 *
 * ## What it will not do
 *
 * Claim a file exists without evidence. Every completed item carries `file`,
 * which says what was checked and by whom; when nothing could be checked it
 * says so (`verified: false`) instead of implying a guarantee that was not made.
 */

import { platform } from '../lib/platform.js';
import { serialize } from '../lib/state.js';

const KEY = (tabId) => `downloads:${tabId}`;
/** Downloads no tab could be attributed to, while anything is being watched. */
const UNATTRIBUTED = 'downloads:unattributed';

/** A test that downloads more than this is not asserting, it is mirroring. */
const MAX_TRACKED = 50;

/** How long a completed download's file may take to appear on disk before it is reported missing. */
const FILE_GRACE_MS = 2_000;

/** Progress events can arrive many times a second; persisting each is wasted work. */
const PROGRESS_WRITE_MS = 250;
const lastProgressWrite = new Map();

/**
 * (3.11) A pending download that shows no new bytes for this long is stalled — and one that has
 * ALL its bytes and still is not complete was never finalised (field report: Edge 157 kept a script
 * download as name.crdownload with every byte in it, and wait_download said only "timed out").
 */
export const STALL_MS = 3_000;
/** How often a wait asks the browser for a pending download's live record. */
const LIVE_POLL_MS = 1_000;

/** chrome.downloads DangerType values that hold a file until a person decides. */
const SCANNING = new Set(['asyncScanning', 'asyncLocalPasswordScanning']);
const HARMLESS = new Set(['safe', 'accepted']);

const session = () => platform.storage.session;

async function stateOf(tabId) {
  const stored = await session().get(KEY(tabId));
  return stored[KEY(tabId)] ?? null;
}

/**
 * Start watching downloads for a tab. Call it BEFORE the click that starts the
 * download: a download that already finished cannot be observed after the fact.
 *
 * On a launched engine the files are saved under their GUID
 * (`behavior: 'allowAndName'`), which keeps a repeated run from colliding with
 * the last one's file and from being silently renamed to "report (3).xlsx" — a
 * rename that would make a filename assertion fail for a reason that has
 * nothing to do with the product.
 */
export async function watch(tabId, { downloadPath } = {}) {
  if (!platform.downloads.available) {
    throw new Error(
      'Download tracking is not available in this engine: the extension build lacks the "downloads" ' +
        'permission. Reload the G9BrowserAgent v2 extension, or run the flow on a launched engine.',
    );
  }
  const began = await platform.downloads.begin(tabId, { downloadPath });
  await serialize(() => session().set({
    [KEY(tabId)]: {
      watching: true,
      mode: began.mode,
      downloadPath: began.downloadPath ?? null,
      since: Date.now(),
      // A fresh window every time, as in v1. A flow that exports twice calls
      // watch → click → wait twice; carrying the first file over made the
      // second wait_download return the FIRST export at once — a pass for a
      // download that had not happened yet.
      items: [],
    },
  }));
  return {
    watching: true,
    mode: began.mode,
    downloadPath: began.downloadPath ?? null,
    note: began.mode === 'extension'
      ? 'Files are saved to the browser\'s own download folder. Completion and size come from the browser\'s ' +
        'download record; the file content cannot be read from the extension.'
      : 'Files are saved under their download GUID in downloadPath and checked on disk when they complete.',
  };
}

export async function stop(tabId) {
  const state = await stateOf(tabId);
  await platform.downloads.end(tabId).catch(() => {});
  await serialize(async () => {
    await session().remove(KEY(tabId));
    // The side list only means something while a watch is running.
    if (!(await anyWatched())) await session().remove(UNATTRIBUTED);
  });
  return { watching: false, seen: state?.items?.length ?? 0 };
}

/**
 * What has downloaded since `watch` was called, with the file facts for every
 * finished item. Facts are gathered once and remembered, so listing twice does
 * not hash a large file twice.
 */
export async function list(tabId) {
  const state = await stateOf(tabId);
  if (!state) {
    return {
      watching: false,
      downloads: [],
      hint: 'Nothing is being watched. Call action:"watch_downloads" BEFORE the click that starts the download.',
    };
  }
  const items = [];
  for (const item of state.items) {
    // (3.11) A download that has not completed is described from the browser's LIVE record:
    // its state, why it waits (paused, dangerous, never finalised) and what gets past it.
    const pending = item.state === 'in_progress';
    const merged = pending ? withLive(item, await liveStatus(item)) : item;
    items.push(present(merged, pending ? null : await factsFor(tabId, item), pending ? { explain: true } : {}));
  }
  const unattributed = (await session().get(UNATTRIBUTED))[UNATTRIBUTED] ?? [];
  return {
    watching: true,
    mode: state.mode,
    downloadPath: state.downloadPath,
    downloads: items,
    completed: items.filter((d) => d.state === 'complete').length,
    empty: items.filter((d) => d.empty).length,
    ...(unattributed.length
      ? {
          unattributed: unattributed.map((item) => present(item, null)),
          unattributedNote:
            'These downloads began while this tab was watched but could not be tied to it — no tab at all, or ' +
            '(tabId set) a tab nobody is watching. They are listed, not claimed.',
        }
      : {}),
  };
}

/**
 * Wait for a download to finish.
 *
 * Downloads are asynchronous and a click returns long before the bytes land, so
 * without this every assertion would be a race. Matching on a filename or URL
 * substring rather than an index, because a flow knows what it asked for and
 * does not know what else the page may fetch.
 *
 * (3.11) A download that does not complete is EXPLAINED, never just timed out: the browser's
 * live record (state, paused, canResume, danger, error, bytes, file name; on Engine 2 what
 * Browser.downloadProgress said) and a hint per cause. `recoverPartial` (opt-in) hands a download
 * whose bytes all arrived but that the browser never finalised to the daemon, which copies the
 * partial file (.crdownload) to its final name (or `savePath`); `removePartial` also deletes the
 * partial after a verified copy. Nothing is deleted without that flag.
 */
export async function waitFor(tabId, { contains = null, timeoutMs = 30_000, recoverPartial = false, removePartial = false, savePath = null } = {}) {
  const budget = Math.max(100, Number(timeoutMs) || 30_000);
  const deadline = Date.now() + budget;
  let lastSeen = 0;
  let lastLive = 0;
  let state = null;
  const matches = (d) => !contains ||
    String(d.filename ?? '').includes(contains) || String(d.url ?? '').includes(contains);
  const live = new Map(); // id → the item merged with the browser's live record
  const pendingOf = async () => {
    const own = state.items.filter((d) => d.state === 'in_progress' && matches(d));
    const unattributed = (await session().get(UNATTRIBUTED))[UNATTRIBUTED] ?? [];
    const aside = unattributed
      .filter((d) => d.state === 'in_progress' && matches(d) && (d.startedAt ?? Date.now()) >= (state.since ?? 0) - 1000)
      .map((d) => ({ ...d, aside: true }));
    return [...own, ...aside];
  };
  const refresh = async () => {
    lastLive = Date.now();
    for (const item of await pendingOf()) {
      const status = await liveStatus(item);
      const merged = withLive(item, status);
      live.set(item.id, merged);
      // The browser finished (or failed) it but the event never reached this list (a restarted
      // worker, a dropped write): its live record is the truth, so the list catches up.
      if (status && status.state !== 'in_progress' && item.tabId != null && !item.aside) {
        await ingest({ ...item, ...status, id: item.id, tabId: item.tabId, endedAt: Date.now() });
      }
    }
  };
  const recovery = (d, waitedMs) => ({
    ...present(d, null, { explain: true }),
    waitedMs,
    // The daemon runs on the browser's machine for both engines and does the file work
    // (daemon/router.js finishFiles → daemon/partial.js); this asks it to.
    recover: {
      target: d.path ?? null,
      expectedBytes: d.totalBytes || d.receivedBytes || 0,
      startedAt: d.startedAt ?? null,
      removePartial: removePartial === true,
      ...(savePath ? { savePath: String(savePath) } : {}),
    },
    recoverNote: 'The browser never finalised this download although every byte arrived; the daemon copies its partial file to the final name (recovery says what it did).',
  });

  while (Date.now() < deadline) {
    state = await stateOf(tabId);
    if (!state) {
      throw new Error(
        'Downloads are not being watched on this tab. Call action:"watch_downloads" BEFORE the click that starts it — ' +
          'a download that already finished cannot be observed after the fact.',
      );
    }
    lastSeen = state.items.length;

    // An item tied to the tab by its own request ('exact') is preferred over one inferred from an
    // origin or the time (Engine 1 has no tab id on a download): a pass on someone else's file is
    // the failure this tool exists to prevent.
    const complete = state.items.filter((d) => d.state === 'complete' && matches(d));
    const done = complete.find((d) => (d.attribution ?? 'exact') === 'exact') ?? complete[0];
    if (done) {
      let facts = await factsFor(tabId, done);
      // The browser reports completion as it finalises the file; give the disk
      // a moment to agree before reporting it missing (a negative check is
      // never cached, so each look is a real one).
      const grace = Math.min(deadline, Date.now() + FILE_GRACE_MS);
      while (facts?.verified && facts.exists === false && Date.now() < grace) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        facts = await factsFor(tabId, done);
      }
      const inferred = done.attribution && done.attribution !== 'exact';
      return {
        ...present(done, facts),
        waitedMs: budget - (deadline - Date.now()),
        ...(inferred
          ? {
              attributionNote:
                `"${done.filename ?? done.url}" was tied to this tab by inference (${done.attribution}), not by a request the tab ` +
                'made: the browser gives a download no tab id. Check that it is the file you expected (pass contains:"…") ' +
                'before reporting a pass.',
            }
          : {}),
      };
    }

    // (3.5) A failure ends the wait at once — also one the browser could not tie to this tab (it is
    // listed aside, but a wait that sits out its timeout on a download that already failed hides why).
    const ended = (d) => (d.state === 'canceled' || d.state === 'interrupted') && matches(d);
    let failed = state.items.find(ended);
    let aside = false;
    if (!failed) {
      const unattributed = (await session().get(UNATTRIBUTED))[UNATTRIBUTED] ?? [];
      failed = unattributed.find((d) => ended(d) && (d.startedAt ?? Date.now()) >= (state.since ?? 0) - 1000);
      aside = !!failed;
    }
    if (failed) {
      const err = new Error(
        `The download of "${failed.filename ?? failed.url}" ${failed.state === 'canceled' ? 'was canceled' : 'was interrupted'}` +
          `${failed.error ? ` (${failed.error})` : ''}. Nothing was saved.` +
          `${failed.error ? ` ${downloadErrorHelp(failed.error, failed.path)}` : ''}` +
          `${aside ? ' (The browser could not tie this download to this tab; it began while the tab was watched.)' : ''}`,
      );
      err.download = present(failed, null);
      throw err;
    }

    if (Date.now() - lastLive >= LIVE_POLL_MS) {
      await refresh();
      // Asked for: a download whose bytes are all there but that the browser has not finalised for
      // STALL_MS is handed to the daemon now rather than at the end of the wait.
      if (recoverPartial === true) {
        const stuck = [...live.values()].find((d) => explainDownload(d).cause === 'unfinalised');
        if (stuck) return recovery(stuck, budget - (deadline - Date.now()));
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  // Timed out. Say what the browser says about every download still pending — and what gets past it.
  if (state) await refresh().catch(() => {});
  const pending = state ? (await pendingOf()).map((d) => live.get(d.id) ?? d) : [];
  if (recoverPartial === true) {
    const whole = pending.find((d) => ['unfinalised', 'finishing'].includes(explainDownload(d).cause));
    if (whole) return recovery(whole, budget);
  }
  const what = contains ? `No completed download matching "${contains}"` : 'No download completed';
  const err = new Error(`${what} within ${budget}ms. ${timeoutStory(pending, lastSeen, { recoverPartial })}`);
  if (pending.length) err.downloads = pending.slice(0, 5).map((d) => present(d, null, { explain: true }));
  throw err;
}

/** (3.11) The browser's live record of a pending download, or null when the platform has none. */
async function liveStatus(item) {
  if (typeof platform.downloads.status !== 'function') return null;
  return platform.downloads.status(item).catch(() => null);
}

/**
 * Bytes over time, per download, across waits and lists in this worker/daemon: a stall is "no new
 * bytes since …", which one look cannot tell.
 */
const byteHistory = new Map();

/** The stored item with the live record over it, and `noBytesForMs`. Pure apart from byteHistory. */
function withLive(item, status, now = Date.now()) {
  const merged = status ? { ...item, ...status, id: item.id, tabId: item.tabId, attribution: item.attribution } : { ...item };
  const bytes = Number(merged.receivedBytes) || 0;
  const seen = byteHistory.get(item.id);
  if (!seen || seen.bytes !== bytes) {
    const at = !seen && bytes === (Number(item.receivedBytes) || 0) ? (item.bytesAt ?? item.startedAt ?? now) : now;
    byteHistory.set(item.id, { bytes, at: Math.min(at, now) });
    if (byteHistory.size > 200) byteHistory.delete(byteHistory.keys().next().value);
  }
  // Engine 2: the last Browser.downloadProgress event already reported these bytes — they have not
  // changed since at least then.
  let since = byteHistory.get(item.id).at;
  const progressAt = Number(merged.progress?.at) || 0;
  if (progressAt && Number(merged.progress.receivedBytes) === bytes) since = Math.min(since, progressAt);
  merged.noBytesForMs = Math.max(0, now - since);
  return merged;
}

/**
 * (3.11) Why a download is not complete, and what gets past it. Pure: `d` is a download record
 * with the browser's live fields (state, paused, canResume, danger, error, receivedBytes,
 * totalBytes, path, url, noBytesForMs). → { cause, hint } — cause is one of failed, dangerous,
 * scanning, paused, no_target, unfinalised, finishing, stalled, receiving; null for a complete one.
 */
export function explainDownload(d = {}) {
  if (!d || d.state === 'complete') return { cause: null, hint: '' };
  const received = Number(d.receivedBytes) || 0;
  const total = Number(d.totalBytes) || 0;
  const quiet = Number(d.noBytesForMs) || 0;
  const secs = Math.round(quiet / 1000);
  if (d.state === 'interrupted' || d.state === 'canceled') {
    return {
      cause: 'failed',
      hint: `${d.error ? `${d.error}: ${downloadErrorHelp(d.error, d.path)}` : 'It ended without a reason.'}${d.canResume ? ' The browser can resume it from its downloads list.' : ''}`.trim(),
    };
  }
  const danger = d.danger == null ? null : String(d.danger);
  if (danger && SCANNING.has(danger)) {
    return { cause: 'scanning', hint: `A security scan of the file is still running (danger:"${danger}"); the browser releases or blocks it when the scan ends. If it never ends, a person decides in the browser's downloads list.` };
  }
  if (danger && !HARMLESS.has(danger)) {
    return {
      cause: 'dangerous',
      hint: `The browser flagged the file as dangerous (danger:"${danger}") and holds it until a person chooses Keep in its downloads list (edge://downloads or chrome://downloads). G9BrowserAgent cannot accept it for them and does not copy it out.`,
    };
  }
  if (d.paused) {
    return {
      cause: 'paused',
      hint: d.canResume
        ? 'It is paused (canResume:true): a person resumes it in the browser\'s downloads list, or the page that paused it does.'
        : 'It is paused and the browser cannot resume it: start the download again.',
    };
  }
  if (!d.path && !d.filename) {
    return {
      cause: 'no_target',
      hint: 'The browser has not chosen where to save it yet: it is most likely showing a Save As dialog ("Ask where to save each file") or asking whether this site may download several files automatically. A person must answer it.',
    };
  }
  if (total > 0 && received >= total) {
    return quiet >= STALL_MS
      ? {
          cause: 'unfinalised',
          hint: `All ${received} bytes arrived ${secs} s ago but the browser never finalised the file: it is still a partial (.crdownload) — the browser waits for something only a person answers (a prompt to allow this site's automatic downloads, a security check) or another extension holds it. Pass recoverPartial:true to copy the partial to its final name (removePartial:true also deletes the partial).`,
        }
      : { cause: 'finishing', hint: `All ${received} bytes arrived; the browser is finalising the file.` };
  }
  if (quiet >= STALL_MS) {
    return { cause: 'stalled', hint: `No new bytes for ${secs} s (${received}${total ? ` of ${total}` : ''} bytes): the server or the page stopped sending.` };
  }
  return { cause: 'receiving', hint: `Still receiving: ${received}${total ? ` of ${total}` : ''} bytes.` };
}

/** (3.11) A short URL for a message: a data: URL is named, not repeated. */
export function shortUrl(url, max = 140) {
  const u = String(url ?? '');
  if (/^data:/i.test(u) && u.length > 60) return `${u.slice(0, Math.max(5, u.indexOf(',') + 1))}… (${u.length} chars)`;
  return u.length > max ? `${u.slice(0, max)}…` : u;
}

/**
 * (3.11) The must-know rule, in the result text itself (agents do not read guides reliably):
 * a page's bytes can be saved WITHOUT the browser's download pipeline.
 */
export function saveHint(d = null) {
  const name = String(d?.filename ?? '').split(/[\\/]/).pop().replace(/\.crdownload$/i, '') || 'file.bin';
  const url = String(d?.url ?? '');
  const src = /^(blob|https?):/i.test(url) && url.length <= 300
    ? `url:"${url}"${/^blob:/i.test(url) ? ' (works while the page has not revoked it)' : ''} or ref:/selector: of the element that shows it`
    : 'ref:/selector: of the element that shows it (img, canvas, video, a) or url:"<its blob:/data:/https URL>"';
  return `To save the bytes without the download pipeline: browser_network action:"fetch" ${src} savePath:"${name}" — on this tab; it returns path, size and sha256.`;
}

function timeoutStory(pending, seen, { recoverPartial = false } = {}) {
  if (!pending.length) {
    return `${seen} download(s) were seen on this tab${seen ? ', none pending that matches' : ''}.` +
      (seen ? '' : ' If the page started it from script, the browser may be asking the person to allow automatic downloads from this site, or the click did not start one.') +
      ` ${saveHint(null)}`;
  }
  const lines = pending.slice(0, 3).map((d) => {
    const why = explainDownload(d);
    const facts = [
      d.state,
      `${Number(d.receivedBytes) || 0}${d.totalBytes ? ` of ${d.totalBytes}` : ''} bytes`,
      ...(d.paused != null ? [`paused:${!!d.paused}`] : []),
      ...(d.canResume ? ['canResume:true'] : []),
      ...(d.danger ? [`danger:"${d.danger}"`] : []),
      ...(d.error ? [`error:"${d.error}"`] : []),
      ...(d.progress?.state ? [`Browser.downloadProgress state:"${d.progress.state}"`] : []),
      ...(d.noBytesForMs >= 1000 ? [`no new bytes for ${Math.round(d.noBytesForMs / 1000)} s`] : []),
    ].join(', ');
    return `"${d.filename ?? shortUrl(d.url)}"${d.path ? ` (${d.path})` : ''}${d.aside ? ' [not tied to this tab]' : ''}: ${facts} — ${why.cause}: ${why.hint}`;
  });
  const stuck = pending.find((d) => explainDownload(d).cause === 'unfinalised');
  const recoverNote = recoverPartial && !stuck ? ' recoverPartial applies only to a download whose bytes all arrived and that nothing holds (a danger check, a pause, a prompt); none here qualifies.' : '';
  return `${seen} download(s) were seen on this tab; ${pending.length} still pending: ${lines.join(' | ')}${pending.length > 3 ? ` | … ${pending.length - 3} more` : ''}.${recoverNote} ${saveHint(stuck ?? pending[0])}`;
}

/**
 * (3.5) What a browser's download error means, and what to do. The codes are chrome.downloads'
 * InterruptReason (Engine 1) and the same names in Engine 2's progress events.
 */
export function downloadErrorHelp(code, path = null) {
  const where = path ? String(path).replace(/[\\/][^\\/]*$/, '') : null;
  const folder = where ? `the folder ${where}` : "the browser's download folder";
  const c = String(code ?? '').toUpperCase();
  if (c === 'FILE_FAILED' || c === 'FILE_ACCESS_DENIED') return `The browser could not write the file: ${folder} may not exist or not be writable (on a browser node, create it). The browser drops such a download without telling the page.`;
  if (c === 'FILE_NO_SPACE') return 'The disk is full.';
  if (c === 'FILE_NAME_TOO_LONG') return 'The file name or path is too long for this system.';
  if (c === 'FILE_TOO_LARGE') return 'The file is too large for this file system.';
  if (c === 'FILE_VIRUS_INFECTED' || c === 'FILE_BLOCKED' || c === 'FILE_SECURITY_CHECK_FAILED') return 'The browser or security software blocked the file.';
  if (c === 'FILE_TRANSIENT_ERROR') return 'A temporary file error; retrying the download usually works.';
  if (c.startsWith('NETWORK_')) return 'The connection failed or timed out while downloading; the page may be offline or the server dropped it.';
  if (c.startsWith('SERVER_')) return 'The server refused or broke off the download (e.g. an expired link, missing authorization, or a wrong range).';
  if (c === 'USER_CANCELED' || c === 'USER_SHUTDOWN') return 'It was canceled (by a person, or because the browser shut down).';
  if (c === 'CRASH') return 'The browser crashed during the download.';
  return '';
}

/**
 * Called for every DownloadEvent the platform reports (wired in tools/index.js).
 *
 * An event for a watched tab updates that tab's list. An event nobody could
 * attribute is kept aside while anything is watched — reported, never claimed.
 */
export async function ingest(evt) {
  if (!evt?.id) return;
  const final = evt.state !== 'in_progress';
  if (!final) {
    const last = lastProgressWrite.get(evt.id) ?? 0;
    if (Date.now() - last < PROGRESS_WRITE_MS) return;
    lastProgressWrite.set(evt.id, Date.now());
  } else {
    lastProgressWrite.delete(evt.id);
  }

  await serialize(async () => {
    const state = evt.tabId != null ? await stateOf(evt.tabId) : null;
    if (state) {
      const index = state.items.findIndex((d) => d.id === evt.id);
      if (index >= 0) {
        // Keep facts already gathered; the event is newer about everything else.
        const prev = state.items[index];
        state.items[index] = { ...prev, ...evt, bytesAt: evt.receivedBytes !== prev.receivedBytes ? Date.now() : prev.bytesAt ?? Date.now() };
      } else {
        if (state.items.length >= MAX_TRACKED) return;
        state.items.push({ ...evt, bytesAt: Date.now() });
      }
      await session().set({ [KEY(evt.tabId)]: state });
      return;
    }
    // (3.5) An event without a tab for an item a watched tab already lists (its END arriving after
    // the worker lost the attribution) updates that item: otherwise the list kept it in progress
    // forever and wait_download timed out on a finished file.
    if (evt.tabId == null) {
      for (const key of await watchKeys()) {
        const other = (await session().get(key))[key];
        const at = other?.items?.findIndex((d) => d.id === evt.id) ?? -1;
        if (at < 0) continue;
        other.items[at] = { ...other.items[at], ...evt, tabId: other.items[at].tabId ?? Number(key.split(':')[1]), attribution: other.items[at].attribution };
        await session().set({ [key]: other });
        return;
      }
    }
    // No tab, or a tab nobody watches (a popup the watched page opened, say):
    // kept aside while anything is watched, with its tabId, never claimed.
    const watched = await anyWatched();
    if (!watched) return;
    const stored = (await session().get(UNATTRIBUTED))[UNATTRIBUTED] ?? [];
    const index = stored.findIndex((d) => d.id === evt.id);
    if (index >= 0) stored[index] = { ...stored[index], ...evt };
    else if (stored.length < MAX_TRACKED) stored.push({ ...evt });
    await session().set({ [UNATTRIBUTED]: stored });
  });
}

async function watchKeys() {
  const keys = typeof session().getKeys === 'function'
    ? await session().getKeys()
    : Object.keys(await session().get(null));
  return keys.filter((k) => /^downloads:\d+$/.test(k));
}

async function anyWatched() {
  return (await watchKeys()).length > 0;
}

/**
 * File facts for one finished download, from the platform — gathered once.
 * Returns null while the download is still running or when no check is possible.
 */
async function factsFor(tabId, item) {
  if (item.state !== 'complete') return null;
  if (item.file) return item.file;
  let facts = null;
  let failure = null;
  try {
    facts = await platform.downloads.inspect(item);
  } catch (err) {
    failure = String(err?.message ?? err);
  }
  const file = facts
    ? { verified: true, ...facts }
    : {
        verified: false,
        reason: failure
          ? `The file check failed: ${failure}`
          : !item.path && platform.name === 'cdp'
            ? 'The browser did not say where the file was saved, so it could not be checked.'
            : 'This engine has no way to check the file; only the browser\'s event stream is known.',
      };
  // A check that failed, or found no file YET, is not remembered: the next
  // list or wait looks again instead of repeating a stale "missing".
  if (failure || (facts && facts.exists === false)) return file;
  // Remember it, so a second list does not hash the same file again.
  await serialize(async () => {
    const state = await stateOf(tabId);
    const stored = state?.items.find((d) => d.id === item.id);
    if (!stored) return;
    stored.file = file;
    await session().set({ [KEY(tabId)]: state });
  });
  return file;
}

function present(item, file, { explain = false } = {}) {
  // A file that was looked for and not found has no size to speak of — zero
  // bytes would read as "empty", which is a different defect.
  const missing = !!file?.verified && file.exists === false;
  const size = file?.verified && !missing ? file.size : null;
  return {
    id: item.id,
    filename: item.filename ?? null,
    url: item.url ?? null,
    path: item.path ?? null,
    state: item.state,
    receivedBytes: item.receivedBytes ?? 0,
    totalBytes: item.totalBytes || null,
    attribution: item.attribution ?? 'unknown',
    ...(item.tabId != null ? { tabId: item.tabId } : {}),
    ...(item.viaTabId != null ? { viaTabId: item.viaTabId } : {}),
    ...(Array.isArray(item.candidates) && item.candidates.length ? { candidates: item.candidates } : {}),
    ...(item.error ? { error: item.error } : {}),
    ...(item.mime ? { mime: item.mime } : {}),
    // The one an assertion usually wants, stated rather than left to arithmetic.
    // Evidence first: a verified size of zero is empty whatever the stream said.
    empty: item.state === 'complete' && (size != null ? size === 0 : !item.receivedBytes),
    ...(missing
      ? {
          missing: true,
          note: 'The browser reported the download complete, but the file is not on disk at this path (moved, ' +
            'deleted, or blocked by security software). Do not treat this as a saved file.',
        }
      : {}),
    durationMs: item.endedAt && item.startedAt ? item.endedAt - item.startedAt : null,
    ...(file ? { file } : {}),
    // (3.11) Not complete: the browser's reason fields and what gets past them.
    ...(item.state !== 'complete' && item.paused != null ? { paused: !!item.paused } : {}),
    ...(item.state !== 'complete' && item.canResume ? { canResume: true } : {}),
    ...(item.state !== 'complete' && item.danger ? { danger: item.danger } : {}),
    ...(item.state !== 'complete' && item.progress ? { progress: item.progress } : {}),
    ...(item.state !== 'complete' && item.noBytesForMs != null ? { noBytesForMs: item.noBytesForMs } : {}),
    ...(explain && item.state !== 'complete' ? stuckFields(item) : {}),
  };
}

function stuckFields(item) {
  const why = explainDownload(item);
  if (!why.cause) return {};
  const blocked = !['receiving', 'finishing'].includes(why.cause);
  return { stuck: { cause: why.cause, hint: why.hint }, ...(blocked ? { saveHint: saveHint(item) } : {}) };
}
