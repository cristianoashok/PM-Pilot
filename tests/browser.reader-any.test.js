'use strict';
/* The charter reader with any charter: read by code in every AI mode, general rules (dates, tables across pages, label tables, the charter word list,
   risk columns by content), everything accounted for, built-in text recognition for scans, photocopies and photos, more file types,
   and the document beside the fields with click-to-fill. Expected values come from the documents themselves (tests/fixtures). */
const test = require('node:test'); const assert = require('node:assert'); const zlib = require('zlib');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures'), b64 = f => fs.readFileSync(path.join(FX, f)).toString('base64');

/* read a file in the page with the app's own reader, then the code read of the charter */
const READ = async ([data, name, type]) => { const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  window.pmpMe.ai = false; await aiSetProject('off', 't'); let calls = 0; window.__hostSample = async () => { calls++; return { text: '{}' }; };
  const tx = await fileText(new File([u], name, { type })); const r = await callAgent('charterin', 'none', 'PROMPT\n\nCHARTER TEXT:\n' + tx, 'complex', new AbortController()); const o = r.out, A = o.__tb || {};
  return { tx: tx.slice(0, 400), project: (o.overview || {}).project, org: (o.overview || {}).organization, objective: (o.overview || {}).objective, start: o.project_start || '', end: o.project_end || '',
    sponsor: ((o.team || []).find(p => /sponsor/i.test(p.role || '')) || {}).name || '', people: (A.lists && A.lists.people && A.lists.people.count) || 0,
    ms: (o.milestones || []).map(m => [m.name, m.due]), risks: (o.risks || []).map(x => [x.risk, x.probability, x.impact, x.mitigation]), scalars: A.scalars || {}, calls,
    tables: tbParse(tx).map(t => [t.name, tbKind(t.headers), t.rows.length]), ocr: P125.ocr ? { pages: P125.ocr.pages, n: P125.ocr.lines.length } : null }; };

test('DADIBAS (PM² template): the fields, team, milestones and risks the charter really has, read by code, AI never asked', { skip: !chromium, timeout: 120000 }, async () => {
  await withPage(async page => { const r = await page.evaluate(READ, [b64('dadibas.pdf'), 'dadibas.pdf', 'application/pdf']);
    assert.strictEqual(r.calls, 0, 'the AI is never asked to read the charter');
    assert.match(r.project, /Digitalization As basic Driver for servitization in Industry and Basic Services/, 'project name from "Project Title:", not the heading "Document Control Information"');
    assert.strictEqual(r.org, 'UNIVERSIDAD POLITÉCNICA DE MADRID', 'organisation from the cover page');
    assert.strictEqual(r.sponsor, 'AEI', '"Project Owner: AEI" is the sponsor');
    assert.match(r.objective || '', /^The goal of this project is to stablish the foundation of a successful project/, 'objective copied from the sentence that states it');
    assert.strictEqual(r.start, '', 'the charter gives no start date, so there is none (never today)');
    assert.strictEqual(r.end, '2027-08-30', 'end date from the milestone "End of the Project" 30/08/27, read day first');
    assert.strictEqual(r.people, 13, 'the 13 people of 4.2 Planned Resources; the reviewer table is not the team');
    assert.strictEqual(r.ms.length, 10, 'all 10 milestones, across the page break'); assert.deepStrictEqual(r.ms[0], ['Project Business Case', '2023-12-31']); assert.deepStrictEqual(r.ms[9], ['End of the Project', '2027-08-30']);
    assert.strictEqual(r.risks.length, 6);
    assert.deepStrictEqual(r.risks[0], ['Unable to find suitable use cases', 'Low', 'High', 'Work out several UCs in parallel'], 'likelihood and impact by what the columns hold; the action is the action text, not the strategy word');
    assert.deepStrictEqual(r.risks[3].slice(0, 3), ['Difficulties to build frameworks', 'Medium', 'High']);
    assert.ok(r.tables.some(t => t[0] === 'Table 2' && t[1] === 'approvals'), 'the approver/reviewer table is an approval list');
  }); });

test('dates: the day/month order is decided once per document; when every date could be either, nothing is guessed', { skip: !chromium }, async () => {
  await withPage(async page => { const r = await page.evaluate(() => { const out = {};
    P125.order = p125DateOrder('Kickoff 03/04/2024. Review 25/04/2024.'); out.dmy = [P125.order, tbDate('03/04/2024'), tbDate('30/08/27')];
    P125.order = p125DateOrder('Kickoff 04/25/2024 and 05/02/2024'); out.mdy = [P125.order, tbDate('05/02/2024')];
    P125.order = p125DateOrder('Kickoff 03/04/2024 and 05/06/2024'); out.amb = [P125.order, P125.ambig, tbDate('03/04/2024')];
    P125.forced = 'dmy'; out.forced = [p125DateOrder('03/04/2024'), (P125.order = 'dmy', tbDate('03/04/2024'))]; P125.forced = ''; return out; });
    assert.deepStrictEqual(r.dmy, ['dmy', '2024-04-03', '2027-08-30']); assert.deepStrictEqual(r.mdy, ['mdy', '2024-05-02']);
    assert.deepStrictEqual(r.amb, ['', true, ''], 'ambiguous: no order, the PM is asked, the date stays empty'); assert.deepStrictEqual(r.forced, ['dmy', '2024-04-03']);
  }); });

test('everything is accounted for: unused tables, rows and columns are listed on the review screen; a table can be pointed at a kind', { skip: !chromium, timeout: 200000 }, async () => {
  await withPage(async page => {
    await page.evaluate(async () => { window.pmpMe.ai = false; await aiSetProject('off', 't'); openSetup(); }); await page.click('[data-supath="charter"]'); await page.waitForTimeout(400);
    await page.setInputFiles('#pjFile', path.join(FX, 'dadibas.pdf')); await page.waitForTimeout(1500); await page.evaluate(() => { const b = document.getElementById('v7Next'); b && b.click(); });
    await page.waitForFunction(() => document.querySelector('#suBody .p125acc'), null, { timeout: 90000 });
    const t = await page.evaluate(() => document.querySelector('#suBody .p125acc').innerText);
    assert.match(t, /Table 2[\s\S]*approval or review list/); assert.match(t, /3\.7 Risks read as risks · columns not used: Status/); assert.match(t, /Document Control Information 6 of 8 lines not used/);
    const rows = await page.evaluate(() => [...document.querySelectorAll('#suBody .surr')].map(r => r.innerText.replace(/\s+/g, ' ')));
    assert.ok(rows.some(x => /^Start date .*Not found/.test(x)), 'no start date shown as found'); assert.ok(!rows.some(x => /Read by AI/.test(x)), 'nothing is labelled as read by AI');
    for (const re of [/^Date prepared Dec 9, 2023 /, /^Success criteria \d+ success criteria 3\.2 Success Criteria/, /^Deliverables \d+ deliverables/, /^Assumptions 1 assumption Under “3\.6 Assumptions”/, /^Constraints 2 constraints Under “3\.5 Constraints”/, /^Approvers Ramiro García Galán \(SP\)/]) assert.ok(rows.some(x => re.test(x)), 'the review lists the charter part: ' + re + ' in ' + JSON.stringify(rows));
    assert.ok(!/3\.2 Success Criteria \d+ rows/.test(t), 'the success criteria table is used, not listed as unused');
    /* point the appendix table at "In scope": it is read as scope on the next read */
    await page.evaluate(() => { const li = [...document.querySelectorAll('.p125acc li')].find(l => /APPENDIX 1/.test(l.innerText)); li.querySelector('select').value = 'scope'; li.querySelector('[data-p125u]').click(); });
    await page.waitForFunction(() => typeof pjUp !== 'undefined' && pjUp && pjUp.stage === 'review' && pjUp.draft && pjUp.draft.meta && pjUp.draft.meta.tb && pjUp.draft.meta.tb.lists.scope, null, { timeout: 60000 });
    const n = await page.evaluate(() => pjUp.draft.meta.tb.lists.scope.count); assert.strictEqual(n, 2, 'the 2 rows of the appendix table are now read as scope');
  }); });

/* a minimal zip (stored, no compression) so OpenDocument and PowerPoint files can be made here */
function zip(files) { const parts = [], cd = []; let off = 0; const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xFFFFFFFF; for (const v of b) x = t[(x ^ v) & 0xFF] ^ (x >>> 8); return (x ^ 0xFFFFFFFF) >>> 0; };
  for (const [name, text] of Object.entries(files)) { const d = Buffer.from(text, 'utf8'), n = Buffer.from(name), c = crc(d);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(c, 14); lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(n.length, 26); parts.push(lh, n, d);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(c, 16); ch.writeUInt32LE(d.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42); cd.push(ch, n); off += 30 + n.length + d.length; }
  const cdb = Buffer.concat(cd), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); const k = Object.keys(files).length; end.writeUInt16LE(k, 8); end.writeUInt16LE(k, 10); end.writeUInt32LE(cdb.length, 12); end.writeUInt32LE(off, 16); return Buffer.concat([...parts, cdb, end]); }
test('more file types open: OpenDocument, PowerPoint, Excel, RTF; an old .doc says how to save it', { skip: !chromium, timeout: 120000 }, async () => {
  const odt = zip({ 'mimetype': 'application/vnd.oasis.opendocument.text', 'content.xml': '<?xml version="1.0"?><office:document-content><office:body><office:text><text:h>Project Charter</text:h><text:p>Project Name: Harbor Lights Upgrade</text:p><text:p>Project Sponsor: Dana Ortiz</text:p><table:table><table:table-row><table:table-cell><text:p>Milestone</text:p></table:table-cell><table:table-cell><text:p>Date</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>Design approved</text:p></table:table-cell><table:table-cell><text:p>2025-03-14</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>Go-live</text:p></table:table-cell><table:table-cell><text:p>2025-09-30</text:p></table:table-cell></table:table-row></table:table></office:text></office:body></office:document-content>' });
  const pptx = zip({ '[Content_Types].xml': '<Types/>', 'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Project Name: Harbor Lights Upgrade</a:t></a:r></a:p><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Milestone</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Date</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Design approved</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>2025-03-14</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:sld>' });
  const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Project Name: Harbor Lights Upgrade\\par Project Sponsor: Dana Ortiz\\par \\trowd Milestone\\cell Date\\cell\\row \\trowd Design approved\\cell 2025-03-14\\cell\\row }';
  await withPage(async page => { const res = {};
    for (const [n, data, type] of [['c.odt', odt.toString('base64'), 'application/vnd.oasis.opendocument.text'], ['c.pptx', pptx.toString('base64'), ''], ['c.rtf', Buffer.from(rtf).toString('base64'), 'application/rtf']]) res[n] = await page.evaluate(READ, [data, n, type]);
    for (const n of ['c.odt', 'c.pptx', 'c.rtf']) { assert.strictEqual(res[n].project, 'Harbor Lights Upgrade', n + ': project name'); assert.ok(res[n].ms.some(m => m[0] === 'Design approved' && m[1] === '2025-03-14'), n + ': milestone table read'); }
    assert.strictEqual(res['c.odt'].sponsor, 'Dana Ortiz'); assert.strictEqual(res['c.rtf'].sponsor, 'Dana Ortiz');
    const xl = await page.evaluate(async () => { await cxLoad('exceljs.min.js', () => !!window.ExcelJS); const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Milestones'); ws.addRow(['Milestone', 'Date']); ws.addRow(['Design approved', '2025-03-14']); ws.addRow(['Go-live', '2025-09-30']); const buf = await wb.xlsx.writeBuffer(); const tx = await fileText(new File([buf], 'c.xlsx')); return tbParse(tx).map(t => [tbKind(t.headers), t.rows.length]); });
    assert.deepStrictEqual(xl, [['milestones', 2]], 'an Excel sheet is read as a table');
    const doc = await page.evaluate(async () => { try { await fileText(new File([new Uint8Array([208, 207, 17, 224])], 'old.doc')); return 'read'; } catch (e) { return e.message; } });
    assert.match(doc, /old Word file \(\.doc\)[\s\S]*Save As/);
  }); });

test('a phone photo of a charter page: the page is found and flattened, its text recognised on this computer, and the label table read', { skip: !chromium, timeout: 240000 }, async () => {
  await withPage(async page => { const r = await page.evaluate(READ, [b64('dadibas-photo-p2.jpg'), 'charter-photo.jpg', 'image/jpeg']);
    assert.ok(r.ocr && r.ocr.n > 20, 'text was recognised'); assert.strictEqual(r.calls, 0, 'nothing was sent to an AI');
    assert.match(r.project || '', /Digitalization As basic Driver for servitization in Industry and Basic/i, 'project title read from the photo');
    assert.strictEqual(r.sponsor, 'AEI');
  }); });

test('a photocopied PDF (tilted, blurred, noisy pages): milestones, team and fields read with built-in text recognition', { skip: !chromium, timeout: 480000 }, async () => {
  await withPage(async page => { const r = await page.evaluate(READ, [b64('dadibas-photocopy-4p.pdf'), 'dadibas-photocopy.pdf', 'application/pdf']);
    assert.deepStrictEqual(r.ocr.pages, [1, 2, 3, 4], 'every page was a picture and was recognised');
    assert.match(r.project || '', /Digitalization As basic Driver/i); assert.match(r.sponsor, /^AE[I1l]$/, 'the sponsor from the scan (shown as "check it" on the review screen)');
    assert.strictEqual(r.ms.length, 10, 'all 10 milestones'); assert.deepStrictEqual(r.ms[9], ['End of the Project', '2027-08-30']);
    assert.strictEqual(r.people, 13, 'the 13 planned resources');
  }); });

test('the original charter file is kept with the project and downloads from the Charter page; no Original tab; the same file again asks "read again or use the earlier read" (remembered for the whole workspace); unsure scanned text says "Check this"', { skip: !chromium, timeout: 300000 }, async () => {
  const { runWizard } = require('./wizard-route');
  await withPage(async page => {
    await runWizard(page, 'dadibas.pdf', { name: 'Original kept' }); await page.waitForTimeout(3000);
    await page.evaluate(() => showTab('charter')); await page.waitForFunction(() => document.getElementById('chsOrig'), null, { timeout: 90000 });
    const ui = await page.evaluate(() => ({ label: document.getElementById('chsOrig').textContent, next: document.getElementById('chsOrig').previousElementSibling.id, tabs: [...document.querySelectorAll('#chsBox [data-cht]')].map(b => b.dataset.cht) }));
    assert.strictEqual(ui.label, 'Original charter'); assert.strictEqual(ui.next, 'chsPdf', 'next to the Download button'); assert.deepStrictEqual(ui.tabs, ['current', 'changes'], 'no Original tab');
    const dl = page.waitForEvent('download', { timeout: 30000 }); await page.evaluate(() => document.getElementById('chsOrig').click()); const d = await dl;
    assert.strictEqual(d.suggestedFilename(), 'dadibas.pdf'); assert.ok(fs.readFileSync(await d.path()).equals(fs.readFileSync(path.join(FX, 'dadibas.pdf'))), 'the downloaded file is the uploaded file, byte for byte');
    /* the same file again (the fingerprint is kept for the whole workspace, so a new project asks too): the question comes up */
    await page.evaluate(async () => { window.pmpMe.ai = false; await aiSetProject('off', 't'); openSetup(); }); await page.waitForTimeout(800); await page.click('[data-supath="charter"]'); await page.waitForTimeout(500);
    await page.setInputFiles('#pjFile', path.join(FX, 'dadibas.pdf')); await page.waitForTimeout(1500); await page.evaluate(() => { const b = document.getElementById('v7Next'); b && b.click(); });
    await page.waitForSelector('dialog.p124dlg[open]', { timeout: 30000 });
    await page.evaluate(() => document.querySelector('dialog.p124dlg [data-a="again"]').click());
    await page.waitForFunction(() => document.querySelector('#suBody .surev'), null, { timeout: 90000 });
    /* a value built from a line the text recognition was unsure of is never shown as read */
    const chk = await page.evaluate(() => { P125.ocr = { pages: [1], lines: [{ page: 1, text: 'UNIVERSIDAD POLITÉCNICA DE MADRID', conf: 0.55, x: 0, y: 0, w: 10, h: 10 }] }; document.querySelector('#suBody .surev').remove(); renderUpload(); const i = document.querySelector('#suBody .surin[data-suv="Organization"]'); return i ? i.closest('.surr').innerText.replace(/\s+/g, ' ') : ''; });
    assert.match(chk, /Check this/); assert.ok(!(await page.evaluate(() => !!document.getElementById('p125DocBtn'))), 'no "Show the document" button');
  }); });

/* scope as two one-column tables ("Project Includes" / "Project Excludes") under the template's guidance sentence: after "Use as" In scope and Out of scope,
   the Charter page shows the table lines, never the guidance sentence, and Out of scope is kept */
test('"Use as" In scope / Out of scope: the table lines reach the Charter page; the template\'s guidance sentence is not a scope item', { skip: !chromium, timeout: 300000 }, async () => {
  await withPage(async page => {
    const click = id => page.evaluate(i => { const b = document.getElementById(i); b && b.click(); }, id);
    await page.evaluate(() => { document.getElementById('pjNew').value = 'Scope tables'; document.getElementById('pjForm').requestSubmit(); }); await page.waitForTimeout(2500);
    await page.evaluate(async () => { window.pmpMe.ai = false; await aiSetProject('off', 't'); if (!document.querySelector('[data-supath]')) openSetup(); }); await page.waitForTimeout(800);
    await page.click('[data-supath="charter"]'); await page.waitForTimeout(400);
    await page.setInputFiles('#pjFile', path.join(FX, 'scope-split.txt')); await page.waitForTimeout(1500); await page.evaluate(() => { const b = document.getElementById('v7Next'); b && b.click(); });
    await page.waitForFunction(() => document.querySelector('#suBody .p125acc'), null, { timeout: 90000 });
    for (const [re, v] of [['Project Includes', 'scope'], ['Project Excludes', 'out']]) {
      await page.evaluate(([s, v]) => { const li = [...document.querySelectorAll('.p125acc li')].find(l => l.innerText.includes('columns: ' + s)); li.querySelector('select').value = v; li.querySelector('[data-p125u]').click(); }, [re, v]);
      await page.waitForFunction(k => pjUp && pjUp.stage === 'review' && pjUp.draft && pjUp.draft.meta.tb.lists[k] && document.querySelector('#suBody .p125acc'), v, { timeout: 60000 });
    }
    await click('suCont'); await page.waitForTimeout(3000);
    await page.evaluate(() => { const b = [...document.querySelectorAll('#scWin button')].find(b => /Confirm all tables/.test(b.textContent)); b && b.click(); }); await page.waitForTimeout(800);
    await page.evaluate(() => { const b = [...document.querySelectorAll('#scWin button')].find(b => /^Close$/.test(b.textContent.trim())); b && b.click(); }); await page.waitForTimeout(800);
    await click('suCont'); await page.waitForTimeout(3500); await click('sgNext'); await page.waitForTimeout(2500); await click('pjSaveCh'); await page.waitForTimeout(6000);
    await page.evaluate(() => showTab('charter')); await page.waitForTimeout(2500);
    const t = await page.evaluate(() => { const c = [...document.querySelectorAll('.p125part')].find(x => /^\s*5\. Scope/.test(x.innerText)); return c ? c.innerText : ''; });
    for (const s of ['Hub connection for the four regional exchanges', 'Master patient index', 'Provider directory', 'Training for regional staff']) assert.ok(t.includes(s), 'in scope: ' + s + ' in ' + t);
    for (const s of ['Changes to hospital record systems', 'Payer claims data', 'Public health reporting']) assert.ok(t.includes(s), 'out of scope: ' + s + ' in ' + t);
    assert.ok(!/Describe the project scope/.test(t), 'the template guidance sentence is not a scope item'); assert.ok(!/Nothing listed/.test(t), 'out of scope is not empty');
  }); });
