'use strict';
/* The route a user takes, click for click: setup wizard (upload, Review, Source check, build, Finish setup), the saved Charter page, then Download Word or PDF.
   Nothing here builds a dataset directly; the app's own buttons do all the work. Downloads are caught as real browser downloads. */
const { fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures');
const click = (page, id) => page.evaluate(i => { const b = document.getElementById(i); if (!b) return false; b.click(); return true; }, id);
/* opts.ai: undefined = AI off; an object = a stand-in model that answers every request with that object (the charter read, the gap fill, every agent) */
async function runWizard(page, file, opts) {
  opts = opts || {};
  if (opts.name) { await page.evaluate(n => { document.getElementById('pjNew').value = n; document.getElementById('pjForm').requestSubmit(); }, opts.name); await page.waitForTimeout(2500); }
  await page.evaluate(async ([ai, place]) => { if (ai === undefined) { window.pmpMe.ai = false; await aiSetProject('off', 't'); } else { window.pmpMe.ai = true; await aiSetProject('full', 't'); window.__hostSample = async inp => { const t = typeof inp === 'string' ? inp : JSON.stringify(inp); if (/Classify each table/.test(t)) return { text: '{"tables":[]}' }; if (place && /Block Placement Agent/.test(t)) { const arr = JSON.parse(t.slice(t.indexOf('[{"id"'), t.lastIndexOf(']') + 1)), s = {}; arr.forEach(b => { s[b.id] = place; }); return { text: JSON.stringify({ suggestions: s }) }; } if (ai === 'faithful') { const i = t.indexOf('CHARTER TEXT:'); if (i >= 0) { const tx = t.slice(i + 14); const o = aoBuildOut(aoFromText(tx).F); Object.keys(o).filter(k => /^__/.test(k)).forEach(k => delete o[k]); return { text: JSON.stringify(o) };} } return { text: JSON.stringify(ai) }; }; } openSetup(); }, [opts.ai, opts.place]);
  await page.click('[data-supath="charter"]'); await page.waitForTimeout(500);
  await page.setInputFiles('#pjFile', path.join(FX, file)); await page.waitForTimeout(6000);
  for (let i = 0; i < 2; i++) { const r = await page.evaluate(() => { const w = document.getElementById('suWin'); const c = [...w.querySelectorAll('button')].filter(b => b.offsetParent && !b.disabled && (/^(v7Next|suNext|aoBuild)$/.test(b.id) || /^(Next|Continue|Create project|Finish|Save|Build)/i.test(b.textContent.trim()))); if (c.length) { c[0].click(); return 'click'; } return 'none'; }); await page.waitForTimeout(2500); if (r === 'none') break; }
  await click(page, 'suCont'); await page.waitForTimeout(3000);
  if (opts.keepAll) { await page.evaluate(() => { const b = document.querySelector('#scWin .sckeepall'); b && b.click(); }); await page.waitForTimeout(800); }
  await page.evaluate(() => { const b = [...document.querySelectorAll('#scWin button')].find(b => /Confirm all tables/.test(b.textContent)); b && b.click(); }); await page.waitForTimeout(800);
  await page.evaluate(() => { const b = [...document.querySelectorAll('#scWin button')].find(b => /^Close$/.test(b.textContent.trim())); b && b.click(); }); await page.waitForTimeout(800);
  await click(page, 'suCont'); await page.waitForTimeout(3500);
  await click(page, 'sgNext'); await page.waitForTimeout(2500);
  await click(page, 'pjSaveCh'); await page.waitForTimeout(6000);
}
async function download(page, fmt) {
  await page.evaluate(() => { showTab('charter'); }); await page.waitForTimeout(1500);
  await page.evaluate(() => document.getElementById('chsPdf').click()); await page.waitForTimeout(500);
  await click(page, 'cxB'); await page.waitForTimeout(200);
  await page.evaluate(f => document.querySelector('[data-cxf="' + f + '"]').click(), fmt); await click(page, 'cxN'); await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('[data-tpl="classic"]').click()); await click(page, 'cxN'); await page.waitForTimeout(300);
  const dl = page.waitForEvent('download', { timeout: 60000 });
  await click(page, 'cxNo'); await page.waitForTimeout(800);
  if (await page.evaluate(() => !!document.getElementById('chtAny'))) await click(page, 'chtAny');
  let d; try { d = await dl; } catch (e) { throw new Error('no download. Dialog says: ' + (await page.evaluate(() => (document.getElementById('cxDlg') || {}).innerText || 'no dialog')).replace(/\n+/g, ' | ').slice(0, 600)); }
  const p = await d.path(); const buf = fs.readFileSync(p); return { name: d.suggestedFilename(), buf };
}
/* the visible text of a downloaded PDF, page by page, without the running header and footer and without a table header repeated at the top of a page */
async function pdfText(page, buf) {
  return page.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const doc = await pmpPdfOpen(u); let s = '';
    for (let n = 1; n <= doc.numPages; n++) { const pg = await doc.getPage(n), tc = await pg.getTextContent(), H = pg.view[3];
      let its = tc.items.filter(i => i.str.trim() && i.transform[5] > H * 0.045 && i.transform[5] < H * 0.955).map(i => i.str);
      if (n > 1) for (let k = Math.min(160, its.length); k >= 2; k--) { const pre = its.slice(0, k).join('').replace(/\s+/g, ''); if (pre.length >= 10 && !/[a-z]/.test(its.slice(0, k).join(' ')) && s.replace(/\s+/g, '').includes(pre)) { its = its.slice(k); break; } }
      s += its.join(' ') + '\n'; } return { text: s, pages: doc.numPages }; }, buf.toString('base64')); }
/* two texts are the same when their letters, digits, $ and % are the same in the same order (the PDF has no paragraph marks) */
const squash = t => t.replace(/[^A-Za-z0-9$%]+/g, '').toLowerCase().replace(/baselinedinpmpiloton([a-z]{3}\d{1,2}\d{4}|date)/, '');
module.exports = { runWizard, download, pdfText, squash };
