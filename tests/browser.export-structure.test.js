'use strict';
/* The export shows every block of the charter in its own place, in the charter's words.
   The round-trip check must notice when a kept table is missing, even when its words appear elsewhere in the file. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures'); const b64 = f => fs.readFileSync(path.join(FX, f)).toString('base64');

test('a kept table that is removed from the export fails the round-trip check (every template, Word and PDF)', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async ([data, file]) => {
      const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file)); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); dataset = { data: d };
      const out = {};
      for (const id of ['classic', 'pmo', 'consulting', 'formal']) for (const fmt of ['docx', 'pdf']) {
        const T = CHT_TEMPLATES.find(t => t.id === id), ex = async M => fmt === 'docx' ? chtDocx(M, T, { paper: 'letter' }) : chtPdf(M, T, { paper: 'letter' });
        const M = await chtModel('current'); const sec = M.more.find(s => s.items.some(x => x.k === 'tbl' && /^WBS area/.test(x.head[0])));
        const tbl = sec && sec.items.find(x => x.k === 'tbl' && /^WBS area/.test(x.head[0]));
        const good = await rtCheck(await ex(M), fmt, d, id);
        sec.items = sec.items.filter(x => x !== tbl);
        const bad = await rtCheck(await ex(M), fmt, d, id);
        out[id + '.' + fmt] = { rows: tbl ? tbl.rows.length : 0, goodOk: good.ok, goodLine: good.line, badOk: bad.ok, badFields: [...new Set(bad.missing.map(m => m.field))], badText: bad.missing.map(m => m.text).join(' | ') };
      }
      return out;
    }, [b64('warrenville-charter.docx'), 'warrenville-charter.docx']);
    Object.entries(r).forEach(([k, v]) => {
      assert.strictEqual(v.rows, 8, k + ': the WBS area table has its 8 rows');
      assert.ok(v.goodOk, k + ': the full export passes: ' + v.goodLine);
      assert.match(v.goodLine, /Charter blocks shown: (\d+) of \1 · table rows in place: (\d+) of \2/, k);
      assert.strictEqual(v.badOk, false, k + ': the export without the table must fail');
      assert.ok(v.badFields.includes('kept.row'), k + ': it names the missing rows: ' + v.badFields);
      assert.match(v.badText, /Business blueprint/, k);
    });
    assert.deepStrictEqual(errors, []);
  });
});

test('the export follows the charter: section names, table columns, risk register, change limits, work breakdown list', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async ([data, file]) => {
      const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file)); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); dataset = { data: d };
      const M = await chtModel('current'), T = CHT_TEMPLATES.find(t => t.id === 'classic');
      const etext = await fileText(new File([await chtDocx(M, T, { paper: 'letter' })], 'x.docx'));
      const heads = etext.split('\n').filter(l => /^\d+\.\d+ /.test(l)); /* the 13 parts (n.0) and the charter's own sections inside them (n.k) */
      const risk = M.more.find(s => s.risk), wbs = M.more.find(s => /^Work breakdown/.test(s.title));
      const li = wbs.items.filter(x => x.k === 'li');
      return { titles: M.titles, heads, name: M.name, riskTitle: risk && risk.title, riskHead: risk && risk.items.find(x => x.k === 'tbl').head, riskIds: risk && risk.items.find(x => x.k === 'tbl').rows.map(x => x[0]),
        riskParas: risk && risk.items.filter(x => x.k === 'p').length, budgetNotes: M.budgetNotes, srcHeads: M.srcHeads, thr: !!M.thresholdTable,
        lvl: li.filter(x => x.lv === 1).length, lvl0: li.filter(x => x.lv === 0).length, merged: li.filter(x => / a\. /.test(x.t)).length, marks: [...new Set(li.map(x => x.mk))],
        text: { total: /Total project budget: \$777,135 for January 4, 2027 – June 4, 2028, including \$86,235 contingency\. This is a Rough Order of Magnitude estimate: /.test(etext), estClass: /Estimate class:/.test(etext), noProject: /No project yet/.test(etext), none: /None recorded at baseline/.test(etext), change: /^Change: .*\| Approver: /m.test(etext) } };
    }, [b64('warrenville-charter.docx'), 'warrenville-charter.docx']);
    assert.strictEqual(r.titles.people, 'People and roles'); assert.strictEqual(r.titles.rules, 'Change control, reporting and communication'); assert.strictEqual(r.titles.method, 'Constraints and assumptions');
    ['People and roles', 'Change control, reporting and communication', 'Risk register', 'Constraints and assumptions', 'Budget', 'Deliverables'].forEach(t => assert.ok(r.heads.some(h => h.endsWith(' ' + t)), 'the section is named as in the charter (as a part or inside one): ' + t + ' in ' + JSON.stringify(r.heads)));
    assert.deepStrictEqual(r.riskHead, ['ID', 'Risk', 'Likelihood', 'Impact', 'Owner', 'Mitigation']);
    assert.deepStrictEqual(r.riskIds, Array.from({ length: 11 }, (_, i) => 'RK' + (i + 1)), 'risks in the charter order');
    assert.ok(r.riskParas >= 1, 'the risk register keeps its own introduction');
    assert.ok(r.text.total, 'the budget range paragraph is printed word for word'); assert.ok(!r.text.estClass, 'no rewritten "Estimate class" line');
    assert.ok(!r.text.noProject, 'no "No project yet"'); assert.ok(!r.text.none, 'no empty risk list next to the register');
    assert.ok(r.thr && r.text.change, 'the change limits are the charter table (Change | Approver)');
    assert.deepStrictEqual(r.srcHeads.bud.slice(0, 3), ['Budget line', 'Category', 'Amount']);
    assert.strictEqual(r.lvl0, 8, 'eight work areas'); assert.ok(r.lvl >= 40, 'each work package is its own line: ' + r.lvl); assert.strictEqual(r.merged, 0, 'no "a. … b. …" on one line');
    assert.deepStrictEqual(errors, []);
  });
});

/* every cell of every table row of the charter is in the export, in its own position (empty cells and repeated values included) */
const dumpText = require('./docx-text.js');
test('the export keeps every cell of every source table row, in place; a dropped repeated value fails the check; no generated sentences', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async ([data, file]) => {
      const bin = atob(data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file)); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); dataset = { data: d };
      const b64 = async blob => { const a = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); };
      const out = { files: {}, drop: {} };
      for (const id of ['classic', 'pmo', 'consulting', 'formal']) { const M = await chtModel('current'), T = CHT_TEMPLATES.find(t => t.id === id); out.files[id] = await b64(await chtDocx(M, T, { paper: 'letter' })); }
      /* the export without one repeated value: RK1 has High in Likelihood and in Impact; the file drops one of them */
      for (const fmt of ['docx', 'pdf']) { const M = await chtModel('current'), T = CHT_TEMPLATES.find(t => t.id === 'classic'); const risk = M.more.find(s => s.risk), tbl = risk.items.find(x => x.k === 'tbl'), row = tbl.rows.find(x => x[0] === 'RK1');
        const before = row.join('|'); row.splice(3, 1); /* Impact */
        const blob = fmt === 'docx' ? await chtDocx(M, T, { paper: 'letter' }) : await chtPdf(M, T, { paper: 'letter' }); const c = await rtCheck(blob, fmt, d, 'classic');
        out.drop[fmt] = { before, ok: c.ok, missing: c.missing.map(m => m.field + ': ' + m.text).join(' || ') }; }
      const good = await rtCheck(await chtDocx(await chtModel('current'), CHT_TEMPLATES[0], { paper: 'letter' }), 'docx', d, 'classic'); out.good = { ok: good.ok, line: good.line };
      return out;
    }, [b64('warrenville-charter.docx'), 'warrenville-charter.docx']);
    const src = dumpText(fs.readFileSync(path.join(FX, 'warrenville-charter.docx')));
    const srcRows = src.filter(l => / \| /.test(l));
    assert.ok(r.good.ok && /table rows in place: (\d+) of \1/.test(r.good.line), 'the full export passes: ' + r.good.line);
    for (const [id, data] of Object.entries(r.files)) {
      const lines = new Set(dumpText(Buffer.from(data, 'base64')));
      const lost = srcRows.filter(l => { const cells = l.split(' | '); return cells.length >= 3 && !lines.has(l); });
      assert.deepStrictEqual(lost.slice(0, 5), [], id + ': every source row with its cells, in order, is in the export (' + lost.length + ' differ)');
      const all = [...lines].join('\n');
      assert.ok(!/^Reporting: /m.test(all) && !/Decisions and risks\./.test(all), id + ': no generated "Reporting:" or "Decisions and risks" sentence');
      assert.ok(!/Linked requirements \|/.test(all) && !/\| Linked requirements/.test(all), id + ': no derived "Linked requirements" column in the Deliverables table');
      assert.ok(!/Total authorized baseline/.test(all) && !/^Subtotal: /m.test(all) && !/^Contingency rule: /m.test(all), id + ': the budget is the charter table, no rebuilt total or notes');
    }
    ['docx', 'pdf'].forEach(f => { assert.strictEqual(r.drop[f].ok, false, f + ': a dropped repeated value fails the check: ' + JSON.stringify(r.drop[f])); assert.match(r.drop[f].missing, /RK1/, f); });
    assert.deepStrictEqual(errors, []);
  });
});
