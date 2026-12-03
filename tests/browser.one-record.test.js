'use strict';
/* One record, several views. The charter ledger is the record; every screen that shows a charter fact shows it as the charter writes it.
   chViewsAudit(d) lists each place where a view disagrees with the record. It must be empty after an import, and it must notice a disagreement. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures'), b64 = f => fs.readFileSync(path.join(FX, f)).toString('base64');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('one record: the screens agree with the charter record (' + file + ')', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async ([data, file]) => {
      const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file, { type: /pdf$/.test(file) ? 'application/pdf' : '' }));
      window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); dataset = { data: d };
      const out = { clean: chViewsAudit(d), ids: d.risks.map(x => x.id), sf: d.success_factors.map(x => x.factor), sf1: d.success_factors[0] };
      /* a screen that keeps its own copy: the audit must notice */
      d.risks[0].id = 'R1'; d.risks[3].impact = 'Low'; d.milestones[2].id = 'X9'; d.success_factors = d.success_factors.slice(0, 4); out.broken = chViewsAudit(d).map(x => x.view + ': ' + x.what);
      return out; }, [b64(file), file]);
    assert.deepStrictEqual(r.clean, [], 'every view agrees with the record');
    assert.deepStrictEqual(r.ids, Array.from({ length: 11 }, (_, i) => 'RK' + (i + 1)), 'the Risks screen uses the charter risk IDs');
    assert.strictEqual(r.sf.length, 13, 'the success measures are the 13 charter objectives'); assert.strictEqual(r.sf[0], 'Schedule'); assert.match(r.sf1.why, /^All three go-lives on their baseline dates/);
    assert.ok(r.broken.some(x => /Risks: .*id R1 but the charter says RK1/.test(x)), r.broken.join(' | ')); assert.ok(r.broken.some(x => /RK4: impact/.test(x))); assert.ok(r.broken.some(x => /Milestones: .*X9/.test(x))); assert.ok(r.broken.some(x => /Success factors: 4 shown, 13/.test(x)));
    assert.deepStrictEqual(errors, []);
  });
});

/* step 2: a change made on any screen reaches the charter page and every export, the baseline stays as signed, and each change is listed under "Changed since baseline" */
const docxText = require('./docx-text.js');
test('one record: a change on another screen shows in the current charter and its exports, the baseline stays, and the change is listed', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async ([data, file]) => {
      const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file));
      window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); dataset = { data: d };
      const b64 = async blob => { const a = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); };
      const T = CHT_TEMPLATES.find(t => t.id === 'classic'); const out = { before: await b64(await chtDocx(await chtModel('current'), T, { paper: 'letter' })), clean: chRecordDiff().length };
      /* edits made on the other screens: planning (a milestone date), risks (impact), budget (an amount) */
      const m = d.milestones.find(x => x.id === 'M4'); out.msOld = m.due; m.due = '2027-04-02'; d.risks.find(x => x.id === 'RK4').impact = 'Low'; const bl = d.budget[0]; out.budOld = bl.budget; bl.budget = 230000;
      out.changes = chChangedList().map(x => x.type + ': ' + x.what);
      out.after = await b64(await chtDocx(await chtModel('current'), T, { paper: 'letter' }));
      cxV = { fmt: 'docx', tpl: 'classic', which: 'current' }; const rc = await rtCheck(await chtDocx(await chtModel('current'), T, { paper: 'letter' }), 'docx', d, 'classic'); out.rt = { ok: rc.ok, line: rc.line, miss: rc.missing.map(m => m.text).join(' | ') };
      out.orig = await b64(await chtDocx(await chtModel('original'), T, { paper: 'letter' }));
      out.page = (await chsPage('current')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      return out; }, [b64('warrenville-charter.docx'), 'warrenville-charter.docx']);
    const L = x => docxText(Buffer.from(x, 'base64')); const before = L(r.before), after = L(r.after), orig = L(r.orig);
    assert.strictEqual(r.clean, 0, 'no change right after the import');
    const row = (lines, re) => lines.find(l => re.test(l));
    assert.match(row(before, /^M4 \|/), /Fri, Mar 26, 2027/); assert.match(row(after, /^M4 \|/), /Fri, Apr 2, 2027/, 'the milestone date shows the new value, in the source style'); assert.match(row(orig, /^M4 \|/), /Mar 26, 2027/, 'the baseline keeps the signed value');
    assert.ok(row(before, /^RK4 \|/).split(' | ')[3] === 'Medium' && row(after, /^RK4 \|/).split(' | ')[3] === 'Low', 'the risk impact cell changes, and only that cell'); assert.strictEqual(row(after, /^RK4 \|/).split(' | ').length, row(before, /^RK4 \|/).split(' | ').length);
    assert.ok(after.some(l => /\$230,000/.test(l)) && !before.some(l => /\$230,000/.test(l)), 'the budget amount shows the new value');
    assert.strictEqual(after.length, before.length, 'no line is added or lost');
    assert.ok(r.changes.some(x => /^Changed milestone: M4 .*date Mar 26, 2027 → Apr 2, 2027/.test(x)), r.changes.join(' | ')); assert.ok(r.changes.some(x => /Changed risk: RK4 .*impact Medium → Low/.test(x))); assert.ok(r.changes.some(x => /Changed budget line: .*amount \$215,000 → \$230,000/.test(x)));
    assert.ok(r.rt.ok, 'the round-trip check expects the changed values: ' + r.rt.line + ' ' + r.rt.miss);
    assert.match(r.page, /Changed since baseline · 3/);
    assert.deepStrictEqual(errors, []);
  });
});
