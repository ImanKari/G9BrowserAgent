/**
 * (3.11) Stuck downloads explained, and page bytes saved without the download pipeline — the pure parts:
 * extension/tools/downloads.js explainDownload / saveHint / shortUrl, extension/tools/fetch.js data: URL
 * handling and the element-source function (run against small fake elements), and daemon/partial.js
 * findPartial on a temp folder. The daemon's recovery end to end is in daemon.test.mjs; Engine 1 over the
 * chrome stub in setup/extensiontest.mjs; Engine 2 live in setup/engine2-livetest.mjs --only savebytes.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { explainDownload, saveHint, shortUrl, STALL_MS } from '../../extension/tools/downloads.js';
import { decodeDataUrl, urlForResult, ELEMENT_SOURCE_FN, REENCODE_FN } from '../../extension/tools/fetch.js';
import { findPartial, recoverPartial } from '../../daemon/partial.js';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'g9-downloads-unit-'));

const pending = (patch = {}) => ({
  state: 'in_progress', path: 'C:\\Users\\qa\\Downloads\\photo.png', filename: 'photo.png', url: 'blob:https://chat.example/1d2c',
  receivedBytes: 100, totalBytes: 100, paused: false, canResume: false, danger: 'safe', noBytesForMs: 0, ...patch,
});

test('explainDownload: every cause, most blocking first, each with what gets past it', () => {
  assert.equal(explainDownload({ state: 'complete' }).cause, null);
  assert.equal(explainDownload(pending({ danger: 'uncommon' })).cause, 'dangerous');
  assert.match(explainDownload(pending({ danger: 'file' })).hint, /Keep in its downloads list.*cannot accept it/);
  assert.equal(explainDownload(pending({ danger: 'asyncScanning' })).cause, 'scanning');
  assert.equal(explainDownload(pending({ danger: 'accepted', paused: true, canResume: true })).cause, 'paused');
  assert.match(explainDownload(pending({ paused: true, canResume: true })).hint, /canResume:true/);
  assert.match(explainDownload(pending({ paused: true })).hint, /cannot resume it: start the download again/);
  assert.equal(explainDownload(pending({ path: null, filename: null })).cause, 'no_target');
  assert.match(explainDownload(pending({ path: null, filename: null })).hint, /Save As|automatically/);
  // Every byte, and quiet for less / more than STALL_MS.
  assert.equal(explainDownload(pending({ noBytesForMs: STALL_MS - 1 })).cause, 'finishing');
  const stuck = explainDownload(pending({ noBytesForMs: STALL_MS + 2_000 }));
  assert.equal(stuck.cause, 'unfinalised');
  assert.match(stuck.hint, /All 100 bytes arrived 5 s ago.*\.crdownload.*recoverPartial:true.*removePartial:true/);
  assert.equal(explainDownload(pending({ receivedBytes: 40, noBytesForMs: STALL_MS })).cause, 'stalled');
  assert.match(explainDownload(pending({ receivedBytes: 40, noBytesForMs: 10 })).hint, /Still receiving: 40 of 100/);
  assert.equal(explainDownload(pending({ receivedBytes: 40, totalBytes: 0, noBytesForMs: 10 })).cause, 'receiving', 'an unknown total is never "all bytes"');
  const failed = explainDownload(pending({ state: 'interrupted', error: 'FILE_FAILED', canResume: true }));
  assert.equal(failed.cause, 'failed');
  assert.match(failed.hint, /FILE_FAILED: The browser could not write the file.*can resume/);
});

test('saveHint: the must-know rule in the text itself — fetch with url, ref or selector and savePath', () => {
  const hint = saveHint(pending({ filename: 'photo.png.crdownload' }));
  assert.match(hint, /browser_network action:"fetch" url:"blob:https:\/\/chat\.example\/1d2c" \(works while the page has not revoked it\) or ref:\/selector:/);
  assert.match(hint, /savePath:"photo\.png"/, 'the partial suffix is not suggested as a name');
  const generic = saveHint(null);
  assert.match(generic, /ref:\/selector: of the element that shows it.*savePath:"file\.bin"/);
  assert.doesNotMatch(saveHint(pending({ url: `data:image/png;base64,${'A'.repeat(500)}` })), /AAAA/, 'a data: URL is not repeated');
  assert.equal(shortUrl(`data:text/plain;base64,${'Q'.repeat(100)}`), 'data:text/plain;base64,… (123 chars)');
});

test('fetch: a data: URL is decoded without a request; a big one is named, not echoed', () => {
  assert.deepEqual(decodeDataUrl(`data:image/png;base64,${Buffer.from('hello!').toString('base64')}`), { contentType: 'image/png', bytesBase64: 'aGVsbG8h', size: 6 });
  assert.equal(decodeDataUrl('data:;base64,QQ==').size, 1);
  assert.equal(decodeDataUrl('data:;base64,QQ==').contentType, 'text/plain');
  assert.equal(decodeDataUrl('data:text/plain,hello'), null, 'not base64: fetched in the page instead');
  assert.equal(decodeDataUrl('https://x.test/a.png'), null);
  assert.match(urlForResult(`data:image/png;base64,${'A'.repeat(300)}`), /^data:image\/png;base64,… \(322 chars\)$/);
  assert.equal(urlForResult('blob:https://x.test/1'), 'blob:https://x.test/1');
});

// A small fake DOM, enough for the element-source function: it only reads properties.
function fakeEl(tag, props = {}, children = []) {
  const win = {
    getComputedStyle: (el) => ({ backgroundImage: el._bg ?? 'none' }),
    URL,
    XMLSerializer: class { serializeToString(el) { return el._xml; } },
  };
  const doc = { defaultView: win, baseURI: 'https://site.test/page/' };
  const el = {
    tagName: tag.toUpperCase(), ownerDocument: doc, ...props,
    querySelector: (sel) => children.find((c) => sel.split(',').map((s) => s.trim().split('[')[0]).includes(c.tagName.toLowerCase())) ?? null,
    querySelectorAll: () => children,
  };
  for (const c of children) c.ownerDocument = doc;
  return el;
}
const source = new Function(`return (${ELEMENT_SOURCE_FN});`)();

test('the element-source function: img/a/background/canvas/svg, a wrapper\'s one image, and refusals', () => {
  assert.deepEqual(source.call(fakeEl('img', { currentSrc: 'blob:https://site.test/9', src: 'x.png' })), { tag: 'img', from: 'currentSrc', url: 'blob:https://site.test/9' });
  assert.deepEqual(source.call(fakeEl('a', { href: 'blob:https://site.test/7' })), { tag: 'a', from: 'href', url: 'blob:https://site.test/7' });
  assert.deepEqual(source.call(fakeEl('video', { currentSrc: '', src: '', poster: 'https://site.test/p.jpg' })), { tag: 'video', from: 'poster', url: 'https://site.test/p.jpg' });
  assert.deepEqual(source.call(fakeEl('div', { _bg: 'linear-gradient(red, blue), url("../img/bg.png")' })), { tag: 'div', from: 'background-image', url: 'https://site.test/img/bg.png' });
  const canvas = source.call(fakeEl('canvas', { width: 3, height: 2, toDataURL: () => 'data:image/png;base64,AAAA' }));
  assert.deepEqual(canvas, { tag: 'canvas', from: 'canvas', dataUrl: 'data:image/png;base64,AAAA', width: 3, height: 2 });
  const tainted = source.call(fakeEl('canvas', { toDataURL: () => { throw new Error('Tainted canvases may not be exported.'); } }));
  assert.equal(tainted.error, 'tainted');
  const svg = source.call(fakeEl('svg', { _xml: '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
  assert.equal(Buffer.from(svg.dataUrl.split(',')[1], 'base64').toString(), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  // A wrapper (a button around a picture and an icon): the one real image inside; svg icons do not count.
  const wrapped = source.call(fakeEl('button', {}, [fakeEl('svg', { _xml: '<svg/>' }), fakeEl('img', { currentSrc: 'https://site.test/gen.png' })]));
  assert.deepEqual(wrapped, { tag: 'img', from: 'inner img currentSrc', url: 'https://site.test/gen.png', inner: true });
  assert.deepEqual(source.call(fakeEl('div', {}, [fakeEl('img', { currentSrc: 'a' }), fakeEl('img', { currentSrc: 'b' })])), { tag: 'div', error: 'several', count: 2 });
  assert.deepEqual(source.call(fakeEl('section')), { tag: 'section', error: 'none', count: 0 });
  // The re-encoder compiles and refuses an image that is not loaded.
  const reencode = new Function(`return (${REENCODE_FN});`)();
  return reencode.call(fakeEl('img', { complete: false })).then((r) => assert.deepEqual(r, { error: 'not-loaded' }));
});

test('findPartial: refuses what it cannot prove; Engine 2\'s file at its own name is final', async () => {
  assert.match((await findPartial('photo.png', 10)).error, /no absolute target path/);
  assert.match((await findPartial(path.join(TMP, 'x.png'), 0)).error, /did not report how many bytes/);
  const dir = fs.mkdtempSync(path.join(TMP, 'dl-'));
  const guid = path.join(dir, '8a7b-guid');
  fs.writeFileSync(guid, Buffer.alloc(12));
  assert.deepEqual(await findPartial(guid, 12), { file: guid, final: true });
  const already = await recoverPartial({ target: guid, expectedBytes: 12 });
  assert.equal(already.alreadyFinal, true);
  assert.equal(already.partialRemoved, false);
  // The stem form Edge used in the report: "name.crdownload" for name.txt.
  fs.writeFileSync(path.join(dir, 'note.crdownload'), Buffer.alloc(5));
  assert.deepEqual(await findPartial(path.join(dir, 'note.txt'), 5), { file: path.join(dir, 'note.crdownload') });
  // A partial of the wrong size is listed, not taken.
  const wrong = await findPartial(path.join(dir, 'other.bin'), 99);
  assert.match(wrong.error, /no partial file of 99 bytes/);
  assert.ok(wrong.candidates.includes('note.crdownload (5 bytes)'));
});

try {
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`  PASS ${name}`);
    } catch (err) {
      console.log(`  FAIL ${name}\n${err?.stack ?? err}`);
      process.exitCode = 1;
      break;
    }
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
