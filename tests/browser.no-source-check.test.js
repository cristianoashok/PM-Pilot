'use strict';
/* The Source check screen is gone (Dec 1). What it asked is settled by code, the import never waits on it, and the AI never places blocks:
   PDF tables are taken as read, a conflict keeps the main document's value, a block code could not place is kept in the charter as written,
   and no block text changes. A numbered section title ends the list above it. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures'); const b64 = f => fs.readFileSync(path.join(FX, f)).toString('base64');
const rd = `window.rd = async (x, n, t) => { const bin = atob(x), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return String(await fileText(new File([u], n, t ? { type: t } : undefined))).trim(); };`;
test('no Source check: tables, conflicts and waiting blocks are settled by code; nothing gates the import; no text changes', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const pdf = await page.evaluate(async ([x, rdS]) => { eval(rdS); const text = await rd(x, 'w.pdf', 'application/pdf'); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text };
      const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'w.pdf'); const L = d.meta.cd.ledger; return { pend: L.tables.filter(t => t.confirm === 'pending').length, n: L.tables.length, need: scUnresolved(d) }; }, [b64('warrenville-charter.pdf'), rd]);
    assert.ok(pdf.n >= 10 && pdf.pend === 0 && pdf.need === 0, 'PDF tables are taken as read: ' + JSON.stringify(pdf));
    const cf = await page.evaluate(async ([a, b, rdS]) => { eval(rdS); const t1 = await rd(a, 'Charter 2027.docx'), t2 = await rd(b, 'RFP 2018.docx'); const text = `===== FILE: Charter 2027.docx =====\n${t1}\n\n===== FILE: RFP 2018.docx =====\n${t2}`; pjUp = { stage: 'guided', path: 'guided', text };
      const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'two files'); const C = d.meta.cd.ledger.conflicts; return { n: C.length, open: C.filter(c => !c.resolved).length, start: d.meta.project_start, by: C.map(c => c.choice) }; }, [b64('conflict-charter.docx'), b64('conflict-rfp.docx'), rd]);
    assert.ok(cf.n >= 4 && cf.open === 0, 'conflicts are settled: ' + JSON.stringify(cf)); assert.strictEqual(cf.start, '2027-03-01', 'the main document\'s value is kept'); assert.ok(cf.by.every(f => f === 'Charter 2027.docx'));
    const rv = await page.evaluate(async ([x, rdS]) => { eval(rdS); const text = await rd(x, 'w.docx'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'w.docx');
      const L = d.meta.cd.ledger.blocks, orig = JSON.stringify(L.map(e => e.text)); L.filter(e => (e.state === 'kept' || e.state === 'doc_note') && (e.type === 'para' || e.type === 'list')).slice(0, 20).forEach(e => { e.state = 'waiting'; delete e.dest; delete e.how; });
      pjUp = { stage: 'review', draft: d, filename: 'w.docx', text }; openSetup(); renderUpload(); await new Promise(r => setTimeout(r, 300));
      return { waiting: L.filter(e => e.state === 'waiting').length, card: !!document.querySelector('#suBody .sccard:not([hidden])') && getComputedStyle(document.querySelector('#suBody .sccard')).display !== 'none', next: document.getElementById('suNext') ? document.getElementById('suNext').disabled : null, same: orig === JSON.stringify(L.map(e => e.text)), sc: scOpen({ get: () => d }) === null && !document.getElementById('scWin') }; }, [b64('warrenville-charter.docx'), rd]);
    assert.deepStrictEqual(rv, { waiting: 0, card: false, next: false, same: true, sc: true });
    assert.deepStrictEqual(errors, []);
  });
});
test('no AI placement: with AI on, no block is sent to the AI and nothing is "suggested"', { skip: !chromium }, async () => {
  await withPage(async page => {
    const r = await page.evaluate(async ([x, rdS]) => { eval(rdS); const text = await rd(x, 'w.docx'); window.pmpMe.ai = true; await aiSetProject('full', 't'); window.__sent = 0; window.__hostSample = async inp => { const t = typeof inp === 'string' ? inp : JSON.stringify(inp); if (/Block Placement Agent/.test(t)) window.__sent++; return { text: '{}' }; }; pjUp = { stage: 'guided', path: 'guided', text };
      const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'w.docx'); pjUp = { stage: 'review', draft: d, filename: 'w.docx', text }; openSetup(); renderUpload(); await new Promise(r => setTimeout(r, 1500));
      return { sent: __sent, sug: d.meta.cd.ledger.blocks.filter(e => e.state === 'suggested').length, allowed: aiAllows('blockplace') }; }, [b64('warrenville-charter.docx'), rd]);
    assert.deepStrictEqual(r, { sent: 0, sug: 0, allowed: false });
  });
});
test('a numbered section title ends the list above it ("7. Deliverables" is not out of scope)', { skip: !chromium }, async () => {
  await withPage(async page => {
    const text = ['6. Scope', 'In Scope', '• Planning and promoting the food and diaper drive.', '• Tracking and reporting total donations collected.', 'Out of Scope', '• Financial fundraising or cash collection.', '• Ongoing operation of the drive beyond the project window.', '7. Deliverables', '1. Completed food and diaper drive.', '2. Final presentation.', '8. Success Criteria', '• Total donation weight is reported.', '10. Assumptions & Risks', '• Risk: Donation totals depend on participation.'].join('\n');
    const r = await page.evaluate(t => { const P = blkPlaceAll(t, cdDocOpt(t)); return { out: P.out, scope: (P.scope || []).flatMap(g => g.items.map(i => i.name)) }; }, text);
    assert.deepStrictEqual(r.out, ['Financial fundraising or cash collection.', 'Ongoing operation of the drive beyond the project window.']);
    assert.deepStrictEqual(r.scope, ['Planning and promoting the food and diaper drive.', 'Tracking and reporting total donations collected.']);
  });
});
test('Food & Diaper charter (PDF): In Scope is the 4 In Scope items only, and the Assumption / Risk lines become assumptions and risks', { skip: !chromium }, async () => {
  await withPage(async page => {
    const r = await page.evaluate(async ([x, rdS]) => { eval(rdS); const text = await rd(x, 'Charter.pdf', 'application/pdf'); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text };
      const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'Charter.pdf'); return { scope: d.epics.map(e => e.summary), risks: d.risks.map(r => [r.risk, r.mitigation, r.impact]), assumptions: d.overview.Assumptions }; }, [b64('food-diaper-real.pdf'), rd]);
    assert.deepStrictEqual(r.scope, ['Planning and promoting the food and diaper drive.', 'Coordinating collection dates and delivery logistics with Loaves & Fishes.', 'Gathering organization materials (logo, mission statement, promotional assets).', 'Tracking and reporting total donations collected (weight or item count).']);
    assert.strictEqual(r.risks.length, 3); assert.deepStrictEqual(r.risks[1], ['Delivery timing and drop-off hours must align with the pantry’s schedule', 'confirm logistics early to avoid delays.', ''], 'a risk keeps its own words and its plan; no rating is guessed');
    assert.strictEqual(r.assumptions, 'Loaves & Fishes can accept the collected food and diaper donations and will share collection-date availability and promotional materials.');
  });
});
test('Food & Diaper charter (PDF): the Deliverables list is kept word for word and shown on the Charter page', { skip: !chromium }, async () => {
  await withPage(async page => {
    const r = await page.evaluate(async ([x, rdS]) => { eval(rdS); const text = await rd(x, 'Charter.pdf', 'application/pdf'); window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text };
      const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'Charter.pdf'); return d.deliverables; }, [b64('food-diaper-real.pdf'), rd]);
    assert.deepStrictEqual(r, ['Completed food and diaper drive — donations collected and delivered to Loaves & Fishes.', 'Donation summary — total weight or item count collected, with diaper counts by size (4, 5, 6).', 'Final presentation — incorporating results and organization materials (logo, mission statement).']);
  });
});
