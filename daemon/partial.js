/**
 * (3.11) A download the browser never finalised, recovered from its partial file — on request only.
 *
 * Field report (Edge 157, Engine 1): a page script clicked an <a download> on a blob: URL; the file
 * sat in Downloads as a .crdownload with every byte in it and Edge never renamed it. The agent
 * copied the partial to the final name by hand. `browser_network wait_download recoverPartial:true`
 * does that, here, because the daemon runs on the browser's machine for both engines (the extension
 * has no file access): downloads.js hands over `recover` = { target, expectedBytes, startedAt,
 * removePartial, savePath }, and this finds the partial, copies it, verifies the copy and — only
 * with removePartial — deletes the partial.
 *
 * Never a guess: the partial must have exactly the bytes the browser reported; several candidates
 * of that size are refused with their names, not picked from. A file the user already has at the
 * target is never overwritten (the copy gets a free " (2)" name instead).
 */

import fsp from 'node:fs/promises';
import { constants as fsConstants, createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Names Chromium gives an unfinished download: "<target>.crdownload" and "Unconfirmed <n>.crdownload". */
const PARTIAL_RE = /\.crdownload$/i;
const UNCONFIRMED_RE = /^Unconfirmed \d+\.crdownload$/i;

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    createReadStream(file).on('data', (c) => hash.update(c)).on('end', resolve).on('error', reject);
  });
  return hash.digest('hex');
}

const statOf = (file) => fsp.stat(file).then((s) => (s.isFile() ? s : null), () => null);

/**
 * Where the partial of `target` is: → { file } or { error, candidates? }. Exported for the unit suite.
 * Order: "<target>.crdownload", "<target without extension>.crdownload", the target itself (Engine 2
 * may write straight to it), then the "Unconfirmed <n>.crdownload" files in the target's folder written
 * since the download began whose size is `expectedBytes` — exactly one must qualify. A partial named
 * for another file is another download's and never taken.
 */
export async function findPartial(target, expectedBytes, { startedAt = null } = {}) {
  if (!target || !path.isAbsolute(String(target))) {
    return { error: 'the browser gave no absolute target path for this download (it has not chosen one, or it saves on another machine).' };
  }
  const want = Number(expectedBytes) || 0;
  if (want <= 0) return { error: 'the browser did not report how many bytes the file has, so a partial cannot be proven whole.' };
  const dir = path.dirname(target);
  const ext = path.extname(target);
  const named = [...new Set([`${target}.crdownload`, ext ? `${target.slice(0, -ext.length)}.crdownload` : null].filter(Boolean))];
  for (const file of named) {
    const st = await statOf(file);
    if (st && st.size === want) return { file };
  }
  // Engine 2 (allowAndName) may write straight to the GUID name: then the file IS at its final path.
  const atTarget = await statOf(target);
  if (atTarget && atTarget.size === want) return { file: String(target), final: true };
  let entries = [];
  try {
    entries = await fsp.readdir(dir);
  } catch (err) {
    return { error: `the folder ${dir} cannot be read (${err.code ?? err.message}).` };
  }
  const since = Number(startedAt) ? Number(startedAt) - 60_000 : 0;
  const seen = [];
  const fit = [];
  for (const name of entries.filter((n) => PARTIAL_RE.test(n))) {
    const file = path.join(dir, name);
    const st = await statOf(file);
    if (!st) continue;
    seen.push(`${name} (${st.size} bytes)`);
    // "<other name>.crdownload" is another download's partial; only an unnamed one can be this one's.
    if (UNCONFIRMED_RE.test(name) && st.size === want && st.mtimeMs >= since) fit.push(file);
  }
  if (fit.length === 1) return { file: fit[0] };
  if (fit.length > 1) {
    return { error: `${fit.length} partial files in ${dir} have exactly ${want} bytes; G9BrowserAgent does not guess which is this download's.`, candidates: fit.map((f) => path.basename(f)) };
  }
  return {
    error: `no partial file of ${want} bytes was found for ${path.basename(target)} in ${dir}.`,
    ...(seen.length ? { candidates: seen.slice(0, 8) } : {}),
  };
}

/** `file`, or "<name> (2)<ext>", "(3)", … — the first that does not exist. */
async function freeName(file) {
  if (!(await fsp.stat(file).catch(() => null))) return file;
  const ext = path.extname(file);
  const stem = ext ? file.slice(0, -ext.length) : file;
  for (let n = 2; n < 100; n++) {
    const next = `${stem} (${n})${ext}`;
    if (!(await fsp.stat(next).catch(() => null))) return next;
  }
  throw new Error(`no free file name next to ${file}.`);
}

/**
 * Copy the partial to the final name (or `savePath`, already resolved by the caller), verify it,
 * and remove the partial only when asked. → the `recovery` object of the result.
 */
export async function recoverPartial({ target, expectedBytes, startedAt = null, removePartial = false, savePath = null } = {}) {
  const found = await findPartial(target, expectedBytes, { startedAt });
  if (found.error) {
    return { recovered: false, reason: found.error, ...(found.candidates ? { candidates: found.candidates } : {}), partialRemoved: false };
  }
  const from = found.file;
  if (found.final && !savePath) {
    return { recovered: true, path: from, size: Number(expectedBytes), sha256: await sha256Of(from), from, alreadyFinal: true, partialRemoved: false, partialNote: 'The file is already at its final name with every byte; nothing was copied.' };
  }
  const wanted = savePath ? path.normalize(String(savePath)) : String(target);
  const dest = await freeName(wanted);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(from, dest, fsConstants.COPYFILE_EXCL);
  const [source, copy] = await Promise.all([sha256Of(from), sha256Of(dest)]);
  const size = (await fsp.stat(dest)).size;
  if (source !== copy || size !== Number(expectedBytes)) {
    await fsp.rm(dest, { force: true }).catch(() => {});
    return { recovered: false, reason: 'the copy did not match the partial (it changed while being copied); nothing was kept.', from, partialRemoved: false };
  }
  let partialRemoved = false;
  let partialNote = 'The partial was left where it is (pass removePartial:true to delete it after a verified copy).';
  if (removePartial === true && !found.final) {
    try {
      await fsp.rm(from);
      partialRemoved = true;
      partialNote = 'The partial was deleted after the copy was verified.';
    } catch (err) {
      partialNote = `The partial could not be deleted (${err.code ?? err.message}); the browser may still hold it open.`;
    }
  }
  return {
    recovered: true,
    path: dest,
    size,
    sha256: copy,
    from,
    ...(dest !== wanted ? { renamedBecause: `${path.basename(wanted)} already exists; it was not overwritten.` } : {}),
    partialRemoved,
    partialNote,
    browserNote: "The browser's own downloads list still shows this download in progress.",
  };
}
