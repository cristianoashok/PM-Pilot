'use strict';
/* Phase 5: the export is read back and compared with the source ledger; a difference blocks the download; status words come from facts. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures'); const b64 = f => fs.readFileSync(path.join(FX, f)).toString('base64');
const CASES = [['warrenville-charter.docx', 6], ['warrenville-charter.pdf', 6], ['layout-harbor-bridge.docx', 5], ['layout-riverside-clinic.pdf', 4]];
for (const [file, govRows] of CASES) test('export round trip: ' + file, { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async ([data, file]) => { const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file, { type: /pdf$/.test(file) ? 'application/pdf' : '' }));
      window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); dataset = { data: d }; const M = await chtModel('current'); const res = {};
      for (const T of CHT_TEMPLATES) for (const fmt of ['docx', 'pdf']) { const blob = fmt === 'docx' ? await chtDocx(M, T, { paper: 'letter' }) : await chtPdf(M, T, { paper: 'letter' }); const c = await rtCheck(blob, fmt, d, T.id); res[T.id + '.' + fmt] = { ok: c.ok, n: c.checked, miss: c.missing.map(m => m.field + ': ' + m.text.slice(0, 60)) }; }
      return { res, gov: M.gov.map(g => [g.role, g.name, g.authority]), cdGov: d.meta.cd.gov.map(g => [g.role, g.holder, g.authority]), status: M.status }; }, [b64(file), file]);
    Object.entries(r.res).forEach(([k, v]) => assert.ok(v.ok && v.n > 5, `${file} ${k} must read back identical: ${JSON.stringify(v)}`));
    assert.strictEqual(r.gov.length, govRows, 'every governance row of the charter is exported'); assert.deepStrictEqual(r.gov, r.cdGov, 'governance rows are word for word, in order');
    assert.match(r.status, /^Baselined in PM Pilot on .+ · awaiting sponsor signatures$/, 'status is not "Approved" before signatures: ' + r.status); assert.deepStrictEqual(errors, []);
  });
});
test('export round trip: a difference blocks the download, and signatures change the status', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async data => { const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], 'w.docx'));
      window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'w.docx'); dataset = { data: d };
      const T = CHT_TEMPLATES.find(t => t.id === 'classic'); const out = {};
      /* a model that drops one governance row and changes one word of another: the file no longer matches the ledger */
      const Mb = await chtModel('current'), gt = Mb.govSrcTable; gt.rows = gt.rows.slice(0, 5); const ai = gt.rows[0].findIndex(c => /Approves/.test(c)); gt.rows[0] = gt.rows[0].map((c, i) => i === ai ? c.replace(/Approves/, 'Rejects') : c);
      const bad = await chtDocx(Mb, T, { paper: 'letter' });
      cxV = { fmt: 'docx', tpl: 'classic', which: 'current' }; try { await cxSaveFile('X - Project Charter (current v1.0) - Classic.docx', bad); out.blocked = false; } catch (e) { out.blocked = e.code === 'roundtrip'; out.msg = e.message; out.missing = (e.missing || []).map(m => m.field); }
      /* the good file passes through the same gate (it reaches the real saver, which needs the Claude app: any other error is fine) */
      const good = await chtDocx(await chtModel('current'), T, { paper: 'letter' }); const c = await rtCheck(good, 'docx', d, 'classic'); out.goodOk = c.ok;
      /* status from facts */
      out.before = (await chtModel('current')).status; d.meta.signatures = [{ role: 'Project Manager', name: 'X', date: '2027-01-04' }]; out.pmOnly = (await chtModel('current')).status;
      d.meta.signatures.push({ role: 'Executive Sponsor', name: 'Assistant City Administrator', date: '2027-01-05' }); out.after = (await chtModel('current')).status; return out; }, b64('warrenville-charter.docx'));
    assert.strictEqual(r.blocked, true, 'a mismatching file is not saved: ' + JSON.stringify(r)); assert.match(r.msg, /does not match the charter/); assert.ok(r.missing.some(f => /governance\./.test(f)), 'it lists what is missing: ' + r.missing);
    assert.ok(r.goodOk, 'the matching file passes'); assert.match(r.before, /awaiting sponsor signatures/); assert.match(r.pmOnly, /awaiting sponsor signatures/, 'a project manager signature alone is not approval');
    assert.match(r.after, /^Approved · signed by Assistant City Administrator on /, r.after); assert.deepStrictEqual(errors, []);
  });
});
