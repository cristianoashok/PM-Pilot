'use strict';
/* Phase 4: documents that disagree are shown side by side and never merged silently; the PM (or an authority choice) decides; scanned pages are refused. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures'); const b64 = f => fs.readFileSync(path.join(FX, f)).toString('base64');
test('a scanned (image-only) page is no longer refused: its text is recognised on this computer', { skip: !chromium, timeout: 180000 }, async () => {
  await withPage(async page => {
    const r = await page.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); try { const t = await fileText(new File([u], 'scan.pdf', { type: 'application/pdf' })); return { t: t.length, pages: P125.ocr && P125.ocr.pages, lines: P125.ocr && P125.ocr.lines.length }; } catch (e) { return { err: e.message }; } }, b64('scanned-page.pdf'));
    assert.ok(!r.err, r.err); assert.deepStrictEqual(r.pages, [2], 'page 2 was a picture and went through text recognition (this test picture is blank, so it has no lines)'); assert.ok(r.t > 50, 'the text of page 1 is read');
  });
});
