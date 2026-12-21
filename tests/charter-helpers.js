'use strict';
/* shared helpers for the charter tests.
   Charter reading: tables are read by code, so the counts and the budget are the same with Claude, Gemini, no AI, a Word file or a PDF.
   The expected numbers come from the charter itself (its Word XML), not from any earlier AI reading. Skipped when Playwright is not installed. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* none */ } }
const { createServer, configFromEnv } = require('./helpers/server');
const FX = path.join(__dirname, 'fixtures'), DOCX = path.join(FX, 'warrenville-charter.docx'), PDF = path.join(FX, 'warrenville-charter.pdf');

/* read the Word file's own tables with no app code: unzip word/document.xml and split rows and cells */
function docxTables(file) { const buf = fs.readFileSync(file); let at = buf.length - 22; while (at > 0 && buf.readUInt32LE(at) !== 0x06054b50) at--; const n = buf.readUInt16LE(at + 10); let p = buf.readUInt32LE(at + 16), xml = '';
  for (let i = 0; i < n; i++) { const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (name === 'word/document.xml') { const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28), s = lo + 30 + lnl + lel; xml = (m === 8 ? zlib.inflateRawSync(buf.subarray(s, s + cs)) : buf.subarray(s, s + cs)).toString('utf8'); }
    p += 46 + nl + el + cl; }
  const dec = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  return xml.split('<w:tbl>').slice(1).map(t => t.split('</w:tbl>')[0]).map(t => t.split(/<w:tr[ >]/).slice(1).map(r => (r.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || []).map(c => dec((c.match(/<w:t(?: [^>]*)?>[^<]*/g) || []).map(x => x.replace(/^<w:t[^>]*>/, '')).join('')).trim()))); }
const money = s => { const m = String(s).replace(/\s/g, '').match(/^\$([\d,]+(\.\d+)?)$/); return m ? +m[1].replace(/,/g, '') : null; };
function expected() { const T = docxTables(DOCX), by = h => T.find(t => t[0] && t[0][0] === h);
  const people = by('Person (position)').length - 1, scope = by('Area').length - 1, milestones = T.find(t => t[0] && t[0][1] === 'Milestone' && t[0][2] === 'Date').length - 1, risks = by('ID') && T.find(t => t[0] && t[0][1] === 'Risk').length - 1;
  const bud = by('Budget line').slice(1), tot = bud.find(r => /^Total$/i.test(r[0])), lines = bud.filter(r => !/^(Sub)?total$/i.test(r[0]) && money(r[2]) != null);
  return { people, scope, milestones, risks, total: money(tot[2]), lines: lines.length, sum: lines.reduce((a, r) => a + money(r[2]), 0) }; }

async function withPage(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }));
  await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const post = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) }); return r; };
  await post('/auth/setup', { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' });
  const browser = await chromium.launch(); const page = await (await browser.newContext()).newPage();
  try { await page.goto(base + '/'); await page.fill('#email', 'ann@x.org'); await page.fill('#pw', 'correct horse battery'); await page.keyboard.press('Enter'); await page.waitForFunction(() => window.pmpMe && window.pmpGateOpen === true, null, { timeout: 25000 }); await page.waitForTimeout(1500); await fn(page); }
  finally { await browser.close(); await new Promise(r => app.server.close(r)); } }


/* all text of a .docx buffer (document.xml), one paragraph per line, for checking an exported charter */
function docxText(buf) { let at = buf.length - 22; while (at > 0 && buf.readUInt32LE(at) !== 0x06054b50) at--; const n = buf.readUInt16LE(at + 10); let p = buf.readUInt32LE(at + 16), xml = '';
  for (let i = 0; i < n; i++) { const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (name === 'word/document.xml') { const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28), st = lo + 30 + lnl + lel; xml = (m === 8 ? zlib.inflateRawSync(buf.subarray(st, st + cs)) : buf.subarray(st, st + cs)).toString('utf8'); } p += 46 + nl + el + cl; }
  const dec = x => x.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  return xml.split(/<\/w:p>/).map(pp => dec((pp.match(/<w:t(?: [^>]*)?>[^<]*/g) || []).map(x => x.replace(/^<w:t[^>]*>/, '')).join(''))).filter(x => x.trim()).join('\n'); }
module.exports = { docxText, chromium, DOCX, PDF, docxTables, money, expected, withPage, fs, path };
