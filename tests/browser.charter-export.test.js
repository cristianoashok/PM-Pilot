'use strict';
/* Charter export: every value comes from the charter itself (Word and PDF versions), the same with a weak AI, a fuller AI and no AI,
   and one project's people never appear in another project's export. Expected values come from the charter's Word XML. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, DOCX, PDF, docxTables, docxText, withPage, fs } = require('./charter-helpers');

const GOLIVE = 'Finance Nov 1, 2027 · HR/Payroll Jan 3, 2028 · Community Development Mar 6, 2028';
function want() { const T = docxTables(DOCX), by = h => T.find(t => t[0] && t[0][0] === h);
  const gov = by('Charter role').slice(1).map(r => ({ role: r[0], holder: r[1], authority: r[2] })), ms = T.find(t => t[0] && t[0][1] === 'Milestone' && t[0][2] === 'Date').slice(1).map(r => ({ id: r[0], name: r[1], approver: r[3] }));
  const people = by('Person (position)').slice(1).map(r => r[0].replace(/^([A-Z][\w'’.-]+(?: [A-Z][\w'’.-]+){1,3}),\s*.+$/, '$1')) /* "Name, Title" is a name and a title: the name is the person */, bud = by('Budget line').slice(1).filter(r => !/^(Sub)?total$/i.test(r[0]) && r[2]).map(r => r[0]), areas = by('Area').slice(1).map(r => ({ name: r[0], desc: r[1] }));
  return { gov, ms, people, bud, areas }; }

/* the stand-in AIs: a weak one that reads little and gets the budget wrong, a fuller one that invents a person, and none */
const STUBS = {
  weak: { overview: { project: 'ERP', organization: 'City', objective: 'Replace old systems' }, team: [{ name: 'Finance Director', role: 'x' }], scope: [{ name: 'General Ledger' }], milestones: [], risks: [], budget: { total: 700000, lines: [] } },
  full: { overview: { project: 'ERP', organization: 'City', objective: 'Replace the legacy systems with BS&A' }, team: [{ name: 'Somebody Invented', role: 'Boss' }, { name: 'Finance Director', role: 'x' }], scope: [{ name: 'Finance and accounting' }], milestones: [], risks: [], budget: { total: 777135, lines: [{ category: 'Everything', amount: 777135 }] } },
  none: null };

/* reads a charter the way the app does: with an AI (stand-in) through the charter agent, or with AI off through the guided form built by code */
const INSTALL = page => page.evaluate(() => { window.__read = async (text, stub, name) => { if (stub) { window.pmpMe.ai = true; await aiSetProject('full', 'test'); window.__hostSample = async inp => { const t = typeof inp === 'string' ? inp : JSON.stringify(inp); if (/Classify each table/.test(t)) return { text: '{"tables":[]}' }; return { text: JSON.stringify(stub) }; };
      const r = await callAgent('charterin', 'none', 'P\n\nCHARTER TEXT:\n' + text, 'complex', new AbortController()); return buildFromCharter(r.out, name); }
    window.pmpMe.ai = false; await aiSetProject('off', 'test'); pjUp = { stage: 'guided', path: 'guided', text }; const out = aoBuildOut(aoFromText(text).F); return buildFromCharter(out, name); }; });
const RUN = (page, b64, name, type, stub, which) => page.evaluate(async ([b64, name, type, stub, which]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const text = await fileText(new File([u], name, { type })); const d = await window.__read(text, stub, name); dataset = { data: d }; const M = await chtModel(which);
  return { M: { team: M.team.map(p => p.name), gov: M.gov, golive: M.golive, ms: M.milestones.map(m => ({ id: m.id, name: m.name, approval: m.approval, golive: m.golive })), budget: M.budget.map(b => ({ label: b.label, amount: b.amount })), total: M.budgetTotal, pkgs: M.pkgs, outs: M.outs, open: M.open.map(o => o.text), sponsor: M.sponsor, owner: M.owner, purpose: M.purpose, groups: M.groups.map(g => g.members), rules: M.rules, constraints: M.constraints, assumptions: M.assumptions, scopeGroups: M.scopeGroups, scopeIntro: M.scopeIntro }, unv: (d.meta.cd && d.meta.cd.unverified) || [] }; },
  [b64, name, type, stub, which]);

/* the second round of fixes: scope groups, whole-item lists, exact change approvers, team roles shown once */
function check2(R, W, label) { const M = R.M, t = (m, a, b) => assert.deepStrictEqual(a, b, label + ': ' + m);
  assert.ok(M.scopeIntro.startsWith('The project has two parts that are both in scope'), label + ': the intro line'); assert.strictEqual(M.scopeGroups.length, 4, label + ': four groups');
  t('headings as the charter writes them', M.scopeGroups.map(g => g.heading), ['A. CPM services: Phase I, On-going Implementation Management (whole project)', 'B. CPM services: Phase II, Pre Go-Live Readiness (before each of the 3 go-lives)', 'C. CPM services: Phase III, Post-Implementation Evaluation (after each go-live)', 'D. BS&A implementation (delivered by BS&A and City staff, overseen by the CPM)']);
  t('items per group', M.scopeGroups.map(g => g.items.length), [15, 2, 5, 9]); t('D shows Area: description', M.scopeGroups[3].items.map(i => [i.name, i.desc]), W.areas.map(a => [a.name, a.desc])); assert.ok(M.scopeGroups[1].items[0].name.startsWith('Testing and training readiness:'), label + ': a colon inside a list item stays in the item');
  t('constraints, one item each', M.constraints, ['The project runs January 4, 2027 – June 4, 2028; the 6-month extension is not funded.', 'The budget ceiling is $777,135, including contingency.', "The City's fiscal year ends April 30. Finance staff are tied up with year-end close and audit preparation in April–June 2027, so no Finance cutover or heavy testing then.", 'Payroll goes live at a calendar-year start (January 3, 2028) to keep W-2s and quarterly tax filings clean.', 'Finance and HR/Payroll go live separately (2017 Addendum #2 Q2.10).', 'Finance has 5 staff; the Finance Director and Senior Accountant each hold 7 ERP roles alongside their regular jobs.', 'IT is outsourced to AIS Labs; there is no internal IT department.', 'Three sites: City Hall, Police Department, Public Works.']);
  assert.strictEqual(M.assumptions.length, 6, label + ': assumptions'); assert.ok(M.assumptions.every(x => x.length > 20), label + ': no assumption cut short');
  const sr = M.rules.filter(r => r.lead === 'Reporting' && r.field).map(r => r.text); t('status reporting is a field: Reporting: <cell as written>', sr, ['Monthly, by the 5th business day']);
  const th = M.rules.filter(r => r.lead === 'Change threshold').map(r => r.text); assert.strictEqual(th.length, 4, label + ': four change thresholds'); assert.ok(th[1].includes('$5,001') && th[1].endsWith('approved by Project sponsor (Assistant City Administrator).'), label + ': the $5,001–$25,000 row says ' + th[1]);
  assert.ok(th[0].endsWith('approved by Client Project Manager.') && th[2].endsWith('approved by Steering Committee.') && th[3].endsWith('approved by City Council.'), label + ': the other approvers exactly');
  const mem = M.groups.join(' | '); assert.ok(!/\(([^()]+)\) \(\1\)/.test(mem), label + ': no role shown twice'); assert.ok(/Administrative Secretary \(Community Development\)(?! \()/.test(mem), label + ': Administrative Secretary (Community Development) once');
  assert.ok(mem.includes('Leonardo Beltran (Senior Accountant - Project contact'), label + ': a different role is still shown'); }
function check(R, W, label) {
  check2(R, W, label);
  const M = R.M, t = (m, a, b) => assert.deepStrictEqual(a, b, label + ': ' + m);
  t('team of 15 named in the charter', M.team, W.people);
  t('governance, word for word', M.gov.map(g => [g.role, g.name, g.authority]), W.gov.map(g => [g.role, g.holder, g.authority]));
  t('every governance row is exported (all six), holders as the charter lists them', M.gov.map(g => g.name), W.gov.map(g => g.holder)); assert.strictEqual(M.gov.length, 6, label + ': six governance rows');
  t('sign-off uses the same names', [M.sponsor, M.gov[1].name, M.owner], ['Assistant City Administrator', 'Finance Director', 'Client Project Manager (our consulting team)']);
  t('19 milestones, exact approvers', M.ms.map(m => [m.id, m.approval]).sort(), W.ms.map(m => [m.id, m.approver]).sort());
  assert.strictEqual(M.ms.length, 19, label + ': milestones');
  const byId = Object.fromEntries(M.ms.map(m => [m.id, m.approval])); assert.strictEqual(byId.M5, 'Finance Director'); assert.strictEqual(byId.M9, 'Assistant City Administrator'); assert.strictEqual(byId.M13, 'Chief Code Official');
  t('three go-lives in the header', M.golive, GOLIVE); t('the go-live milestones are marked', M.ms.filter(m => m.golive).map(m => m.id).sort(), ['M12', 'M15', 'M8']);
  t('budget line names exactly as written', M.budget.map(b => b.label), W.bud); assert.strictEqual(M.total, 777135, label + ': total'); assert.strictEqual(M.budget.length, 17);
  const cpm = M.pkgs.filter(p => p.part === 'cpm'), areas = M.pkgs.filter(p => p.part === 'area'); assert.strictEqual(cpm.length, 3, label + ': CPM parts'); assert.strictEqual(areas.length, 9, label + ': BS&A areas');
  t('CPM bullet counts 15 / 2 / 5', cpm.map(p => p.items.length), [15, 2, 5]); assert.ok(/^CPM services: Phase I, On-going Implementation Management/.test(cpm[0].name)); assert.ok(/Phase II, Pre Go-Live Readiness/.test(cpm[1].name)); assert.ok(/Phase III, Post-Implementation Evaluation/.test(cpm[2].name));
  t('the 9 areas with their descriptions', areas.map(p => [p.name, p.items[0]]), W.areas.map(a => [a.name, a.desc]));
  assert.strictEqual(M.pkgs.length, 12, label + ': in scope 3 + 9');
  assert.strictEqual(M.outs.length, 12, label + ': out of scope'); assert.ok(M.outs[2].startsWith('Utility billing replacement; the City keeps its current utility billing system'), label + ': a semicolon stays inside its item');
  assert.ok(!M.outs.some(x => /^the City keeps/i.test(x)), label + ': no item starts after a semicolon');
}

test('the export copies the charter word for word: Word and PDF, weak AI, fuller AI and no AI', { skip: !chromium }, async () => {
  const W = want(); assert.strictEqual(W.people.length, 15); assert.strictEqual(W.bud.length, 17);
  await withPage(async page => {
    await INSTALL(page); const rows = [];
    for (const [file, type, nm] of [[DOCX, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word'], [PDF, 'application/pdf', 'pdf']])
      for (const stub of ['weak', 'full', 'none']) { const R = await RUN(page, fs.readFileSync(file).toString('base64'), nm === 'word' ? 'c.docx' : 'c.pdf', type, STUBS[stub], 'original'); check(R, W, nm + '/' + stub); rows.push(`${nm} + ${stub} AI: team ${R.M.team.length}, in scope ${R.M.pkgs.filter(p => p.part === 'cpm').length}+${R.M.pkgs.filter(p => p.part === 'area').length}, out ${R.M.outs.length}, milestones ${R.M.ms.length}, budget $${R.M.total.toLocaleString()} (${R.M.budget.length} lines), go-lives ${R.M.golive.split(' · ').length}, not verified ${R.unv.length}`); }
    console.log(rows.join('\n'));
    /* the live "current" version of the charter reads the same */
    const C = await RUN(page, fs.readFileSync(DOCX).toString('base64'), 'c.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', STUBS.weak, 'current'); check(C, W, 'word/current');
  }); });

test('an AI value that is not in the charter is not saved: it is listed as Not verified', { skip: !chromium }, async () => {
  await withPage(async page => {
    await INSTALL(page); const R = await RUN(page, fs.readFileSync(DOCX).toString('base64'), 'c.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', STUBS.none, 'original');
    const P = await page.evaluate(() => { const text = 'Project overview\nThe project will replace the old billing system.\n\nPeople\nAnn Lee, Sponsor\n'; const out = { overview: { project: 'Billing', objective: 'Modernise everything with synergy' }, team: [{ name: 'Ann Lee', role: 'Sponsor' }, { name: 'Zed Invented', role: 'Chief Wizard' }], milestones: [{ name: 'Kickoff', due: '2027-01-04', approver: 'Mr Nobody' }], budget: { total: 0, lines: [{ category: 'Made up line', amount: 5 }] } };
      const cd = cdApply(out, text); return { cd: cd.unverified.map(u => u.kind + ': ' + u.value), obj: out.overview.objective, team: out.team.map(p => p.name + '|' + p.role), appr: out.milestones[0].approver, lines: out.budget.lines.length }; });
    assert.deepStrictEqual(P.cd, ['Objective: Modernise everything with synergy', 'Person: Zed Invented', 'Approver: Mr Nobody', 'Budget line: Made up line']); assert.strictEqual(P.obj, ''); assert.deepStrictEqual(P.team, ['Ann Lee|Sponsor']); assert.strictEqual(P.appr, ''); assert.strictEqual(P.lines, 0);
    assert.ok(R.unv.length === 0, 'nothing from the real charter is flagged'); }); });

test('two projects: each export shows only its own people', { skip: !chromium }, async () => {
  await withPage(async page => {
    await INSTALL(page); const r = await page.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const text = await fileText(new File([u], 'c.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })); const A = await window.__read(text, null, 'a.docx');
      const B = buildFromCharter({ overview: { project: 'Project Z', organization: 'Z Corp' }, team: [{ name: 'Priya Zed', role: 'Executive Sponsor' }, { name: 'Omar Zed', role: 'Business Owner' }, { name: 'Lena Zed', role: 'Project Manager' }], milestones: [{ name: 'Kickoff', due: '2027-01-04' }] }, 'b.docx');
      const names = M => M.team.map(p => p.name).join('|') + '#' + M.gov.map(g => g.name).join('|') + '#' + M.sponsor + '#' + M.owner; const out = {};
      /* the saved team list of the OTHER project is loaded in memory, as after a project switch */
      dataset = { data: A }; teamMembers = B.team.map(p => ({ ...p, joined: '2027-01-01', left: '', aliases: [] })); teamStamp = { a: teamMembers, pid: 'some-other-project' }; out.aInTeamAll = teamAll().map(p => p.name).includes('Priya Zed'); out.a = names(await chtModel('original'));
      dataset = { data: B }; teamMembers = A.team.map(p => ({ ...p, joined: '2027-01-01', left: '', aliases: [] })); teamStamp = { a: teamMembers, pid: 'some-other-project' }; out.bInTeamAll = teamAll().map(p => p.name).includes('Finance Director'); out.b = names(await chtModel('original'));
      out.aNames = A.team.map(p => p.name).join('|'); out.bNames = B.team.map(p => p.name).join('|'); return out; }, fs.readFileSync(DOCX).toString('base64'));
    assert.strictEqual(r.aInTeamAll, false, 'the other project\'s saved team is ignored'); assert.strictEqual(r.bInTeamAll, false);
    assert.ok(r.a.startsWith(r.aNames + '#'), 'project A shows its own 15 people'); assert.ok(!/Zed/.test(r.a), 'no Project Z person in the Warrenville export');
    assert.ok(r.b.startsWith(r.bNames + '#'), 'project B shows its own people'); assert.ok(!/Finance Director|Assistant City/.test(r.b), 'no Warrenville person in the other export'); }); });

test('the Word files of all five templates carry the charter values and nothing from another project', { skip: !chromium }, async () => {
  const W = want();
  await withPage(async page => {
    await INSTALL(page); const files = await page.evaluate(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], 'c.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })); dataset = { data: await window.__read(text, null, 'c.docx') }; teamMembers = [{ name: 'Priya Zed', role: 'Executive Sponsor', joined: '2027-01-01', left: '', aliases: [] }]; teamStamp = { a: teamMembers, pid: 'other' };
      const out = []; for (const T of CHT_TEMPLATES) { const blob = await chtBuild({ which: 'original', fmt: 'docx', paper: 'letter', accent: null }, T, false); const ab = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192)); out.push([T.id, btoa(s)]); } return out; }, fs.readFileSync(DOCX).toString('base64'));
    assert.strictEqual(files.length, 5);
    for (const [id, b64] of files) { const tx = docxText(Buffer.from(b64, 'base64'));
      assert.ok(tx.includes(GOLIVE), id + ': three go-lives are shown'); assert.ok(tx.split('\n').some(l => l.trim() === GOLIVE || l.trim() === 'Target go-live: ' + GOLIVE), id + ': the go-lives are one line of their own, not squeezed into a key figure'); assert.ok(!/^(Status|Effective|Term|Budget)\b.*Finance Nov 1/.test(tx), id + ': nothing wraps beside them'); assert.ok(!/Priya Zed|Project Z/.test(tx), id + ': nothing from another project');
      assert.ok(tx.includes('Assistant City Administrator') && tx.includes('Finance Director') && tx.includes('Client Project Manager (our consulting team)'), id + ': sign-off and governance names');
      assert.ok(!tx.split('\n').some(l => /^(Executive Sponsor|Business Owner|Project Manager|Technical Lead) \(/.test(l)), id + ': no role label added to an approver or a name');
      assert.ok(tx.includes('Utility billing replacement; the City keeps its current utility billing system'), id + ': out of scope item whole');
      for (const b of W.bud.slice(0, 3)) assert.ok(tx.includes(b), id + ': budget line ' + b); assert.ok(/777,135/.test(tx), id + ': budget total'); } }); });
