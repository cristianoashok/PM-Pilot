'use strict';
/* Charter reading: tables are read by code, so the counts and the budget are the same with Claude, Gemini, no AI, a Word file or a PDF.
   The expected numbers come from the charter itself (its Word XML), not from any earlier AI reading. Skipped when Playwright is not installed. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, DOCX, PDF, expected, withPage, fs, path } = require('./charter-helpers');

const SUM = (page, file, type) => page.evaluate(async ([b64, name, type]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], name, { type })); const A = tbMerge({ overview: {} }, text); const L = A.lists, B = A.budget || {};
  return { people: L.people.count, scope: L.scope.count, milestones: L.milestones.count, risks: L.risks.count, total: B.total, lines: B.rows, sum: B.sum, ok: B.ok, names: L.people.rows.map(r => r.label), ms: L.milestones.rows.map(r => r.label + '|' + r.detail), rk: L.risks.rows.map(r => r.label), sc: L.scope.rows.map(r => r.label), bl: B.lines.map(r => r.label + '|' + r.detail) }; },
  [fs.readFileSync(file).toString('base64'), path.basename(file), type]);

test('tables are read by code: Word and PDF give the counts and budget the charter itself has', { skip: !chromium }, async () => {
  const E = expected(); assert.deepStrictEqual([E.people, E.scope, E.milestones, E.risks, E.total, E.lines], [15, 9, 19, 11, 777135, 17], 'expected values taken from the charter XML');
  assert.strictEqual(E.sum, E.total, 'the charter\'s own lines add up to its own total');
  await withPage(async page => {
    const W = await SUM(page, DOCX, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), P = await SUM(page, PDF, 'application/pdf');
    for (const [k, R] of [['word', W], ['pdf', P]]) { assert.deepStrictEqual([R.people, R.scope, R.milestones, R.risks, R.total, R.lines, R.sum, R.ok], [E.people, E.scope, E.milestones, E.risks, E.total, E.lines, E.sum, true], k + ' counts'); }
    assert.deepStrictEqual(P.names, W.names, 'same people, same order'); assert.deepStrictEqual(P.sc, W.sc); assert.deepStrictEqual(P.rk, W.rk); assert.deepStrictEqual(P.ms.map(x => x.split('|')[0]), W.ms.map(x => x.split('|')[0])); assert.deepStrictEqual(P.bl.map(x => x.split('|')[1]), W.bl.map(x => x.split('|')[1]));
  }); });

/* stand-in providers: one that lists only the obvious people and loses the budget (like a weak run), one that is fuller but wrong about the budget */
test('the same counts and budget whatever the AI would answer: the charter is read by code and the AI is never asked', { skip: !chromium }, async () => {
  const E = expected();
  await withPage(async page => {
    const run = (variant) => page.evaluate(async ([b64, variant]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], 'c.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      window.pmpMe.ai = true; const calls = []; window.__hostSample = async inp => { const t = typeof inp === 'string' ? inp : JSON.stringify(inp); calls.push(t.length); let o;
        if (/Classify each table/.test(t)) o = { tables: [] }; else if (/return only these fields/.test(t)) o = {}; else if (variant === 'weak') o = { overview: { project: 'City of Warrenville ERP Implementation (BS&A Software)', organization: 'City of Warrenville, Illinois (DuPage County)', objective: 'Replace things' }, team: [{ name: 'Finance Director', role: 'x' }, { name: 'AP Clerk', role: 'x' }, { name: 'Deputy Police Chief', role: 'x' }], scope: [{ name: 'General Ledger' }], milestones: [{ name: 'Charter approved; project kickoff', due: '2027-01-04' }], risks: [], budget: { total: 700000, lines: [] } };
        else if (variant === 'full') o = { overview: { project: 'City of Warrenville ERP Implementation (BS&A Software)', organization: 'City of Warrenville, Illinois (DuPage County)', objective: 'Replace the legacy systems' }, team: [{ name: 'Finance Director', role: 'x' }, { name: 'AP Clerk', role: 'x' }, { name: 'Somebody Invented', role: 'x' }], scope: [{ name: 'Finance and accounting' }], milestones: [], risks: [], budget: { total: 777135, lines: [{ category: 'All', amount: 777135 }] } };
        else o = { overview: {}, team: [], scope: [], milestones: [], risks: [], budget: { total: 0, lines: [] } };
        return { text: JSON.stringify(o) }; };
      const r = await callAgent('charterin', 'none', 'PROMPT\n\nCHARTER TEXT:\n' + text, 'complex', new AbortController()), o = r.out, A = o.__tb;
      return { people: o.team.length, scope: o.scope.length, milestones: o.milestones.length, risks: o.risks.length, total: o.budget.total, lines: o.budget.lines.length, missedPeople: A.lists.people.missed.length, extras: A.lists.people.extras, aiPeople: A.lists.people.ai, aiTotalAccepted: A.budget.aiAccepted, aiTotal: A.budget.aiTotal, objective: o.overview.objective, calls: calls.length }; }, [fs.readFileSync(DOCX).toString('base64'), variant]);
    const res = {}; for (const v of ['weak', 'full', 'none']) res[v] = await run(v);
    const core = r => [r.people, r.scope, r.milestones, r.risks, r.total, r.lines];
    for (const v of ['weak', 'full', 'none']) assert.deepStrictEqual(core(res[v]), [E.people, E.scope, E.milestones, E.risks, E.total, E.lines], v);
    for (const v of ['weak', 'full', 'none']) assert.strictEqual(res[v].calls, 0, 'the AI is never asked to read the charter (' + v + ')');
    for (const v of ['weak', 'full', 'none']) assert.strictEqual(res[v].objective, "Replace the City's separate legacy finance, payroll and permit systems with one integrated BS&A ERP, delivered on time and within budget, with a Client Project Manager overseeing the vendor for the City", 'the objective is copied from the overview table, not the AI (' + v + ')'); console.log('side by side (weak AI / fuller AI / no AI):', JSON.stringify(res));
  }); });

test('budget lines that do not add up to the total are flagged and never re-added', { skip: !chromium }, async () => {
  await withPage(async page => {
    const r = await page.evaluate(() => { const t = 'Budget\nTABLE (columns: Budget line | Amount)\nBudget line: Design | Amount: $100,000\nBudget line: Build | Amount: $200,000\nBudget line: Total | Amount: $350,000\n'; const o = { overview: {}, budget: { total: 300000 } }; const A = tbMerge(o, t); return { ok: A.budget.ok, sum: A.budget.sum, total: A.budget.total, out: o.budget.total }; });
    assert.deepStrictEqual(r, { ok: false, sum: 300000, total: 350000, out: 350000 }, 'the stated total stays 350,000 and the mismatch is reported'); }); });

test('the review screen shows the honest status, clickable counts and the budget; no "AI missed" notes', { skip: !chromium }, async () => {
  await withPage(async page => {
    const r = await page.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const text = await fileText(new File([u], 'c.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      window.pmpMe.ai = true; window.__hostSample = async inp => { const t = typeof inp === 'string' ? inp : JSON.stringify(inp); if (/Classify each table/.test(t)) return { text: '{"tables":[]}' };
        return { text: JSON.stringify({ overview: { project: 'City of Warrenville ERP Implementation', organization: 'City of Warrenville', objective: 'Replace the legacy systems' }, team: [{ name: 'Finance Director', role: 'x' }, { name: 'AP Clerk', role: 'x' }], scope: [{ name: 'General Ledger' }], milestones: [], risks: [], budget: { total: 700000, lines: [] } }) }; };
      pjUp = { stage: 'pick', path: 'charter' }; if (typeof pjOpenUp === 'function') { try { pjOpenUp(); } catch (e) { /* ignore */ } } renderUpload(); await readCharter(null, text); await new Promise(r => setTimeout(r, 600));
      const body = document.getElementById('suBody'); const rows = [...document.querySelectorAll('#suBody .surr')].map(x => x.textContent.replace(/\s+/g, ' ').trim().slice(0, 140));
      const btn = document.querySelector('#suBody .tbcount'); let modal = null; if (btn) { btn.click(); const m = document.getElementById('tbModal'); modal = m ? m.querySelectorAll('li').length : 0; if (m) m.remove(); }
      return { stage: pjUp.stage, rows, msgs: [...document.querySelectorAll('#suBody .tbmsg')].map(x => x.textContent.trim().slice(0, 160)), modal, counts: document.querySelectorAll('#suBody .tbcount').length, has: !!body }; }, fs.readFileSync(DOCX).toString('base64'));
    console.log('review:', JSON.stringify(r, null, 1));
    assert.strictEqual(r.stage, 'review'); assert.ok(r.counts >= 4, 'counts are clickable'); assert.ok(!r.msgs.some(m => /^(AI missed|The AI listed)/.test(m)), 'no notes comparing the AI with the table'); assert.ok(r.modal > 0, 'the row list opens');
    assert.ok(r.rows.some(x => /Read from table/.test(x)), 'status says read from table'); assert.ok(!r.rows.some(x => /In the charter/.test(x)), 'the old status is gone'); }); });
