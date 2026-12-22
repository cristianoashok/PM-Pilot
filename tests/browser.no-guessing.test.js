'use strict';
/* No guessing, and AI fills tied to this project.
   Commitments, approvals, money and real people are never filled by code or AI: they come from the source or the PM, or show "To be confirmed".
   Every AI item must link to a fact of this project, or code rejects it. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures');

/* a small test charter for a streaming app */
const SETUP = () => {
  window.pmpMe.ai = true; return aiSetProject('full', 't').then(() => {
    dataset = { data: { overview: { Project: 'Streamly' }, team: [{ name: 'Maya Patel', role: 'Product owner', group: 'Product', email: 'maya.patel@streamly.test' }, { name: 'Sam Cole', role: 'Engineer', group: 'Eng', email: '' }],
      epics: [{ key: 'D1', summary: 'Live video streaming platform' }, { key: 'D2', summary: 'Subscriber accounts and billing' }],
      milestones: [{ id: 'M1', milestone: 'Streaming beta', due: '2027-04-30', owner: '' }, { id: 'M2', milestone: 'Public launch', due: '2027-08-31', owner: '' }],
      sprints: [], budget: [], risks: [], gate_reviews: [],
      meta: { project_start: '2027-01-04', project_end: '2027-09-30', cd: { objectives: [{ objective: 'Stream live video to subscribers on mobile' }] } } } };
    SX.S = sxBlank(); SX.R = rtBlank(); SX.S.exclusions = [{ id: 'OS1', text: 'Linux desktop client' }]; SX.R.reqs = [{ id: 'R1', text: 'Adaptive bitrate video streaming for mobile' }]; SX.loaded = true; SX.pid = curPid(); });
};

test('A. guesses are gone: emails, first-name matching, Needs mapping, ratings, placeholder rows, methodology', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(SETUP);
    const r = await page.evaluate(() => {
      const o = {};
      o.exact = findPerson('Maya Patel') && findPerson('Maya Patel').name; o.first = findPerson('Maya') || null; o.mail = findPerson('maya.patel@streamly.test') && findPerson('maya.patel@streamly.test').name; o.firstOnlySam = findPerson('sam') || null;
      o.possible = possiblePerson('Maya') && possiblePerson('Maya').name; o.possibleExact = possiblePerson('Maya Patel') || null;
      o.cnFirst = cnGuessPerson('Maya'); o.cnFull = cnGuessPerson('Maya Patel');
      o.st = [cnGuessStatus('Zorblax'), cnGuessStatus(''), cnGuessStatus('In Progress'), cnGuessStatus('Done')]; o.ty = [cnGuessType('Widget'), cnGuessType(''), cnGuessType('Bug'), cnGuessType('Story')];
      const d = JSON.parse(JSON.stringify(dataset.data));
      const apply = (kind, rows) => { gapApply(d, { id: 'g_' + kind, kind }, { kind, data: { rows }, source: 'ai' }); };
      apply('risks', [{ risk: 'Vendor delay', probability: '', impact: '', owner: '', mitigation: '' }, { risk: '', probability: 'High', impact: 'High', owner: '', mitigation: '' }]);
      apply('budget', [{ category: '', amount: '', note: '' }]); apply('milestones', [{ name: '', due: '', owner: '' }]); apply('team', [{ name: '', role: 'Tester', group: '', email: '' }]); apply('gates', [{ name: '', due: '', approver: '' }]);
      o.risks = d.risks; o.budget = d.budget; o.ms = d.milestones.length; o.team = d.team.length; o.gates = d.gate_reviews;
      o.meth = reMethod(); o.methLabel = RE_METHODS[reMethod()].label; o.blank = rmBlank(null).methodology;
      return o; });
    assert.strictEqual(r.exact, 'Maya Patel'); assert.strictEqual(r.first, null, 'a first name alone does not match a person'); assert.strictEqual(r.firstOnlySam, null); assert.strictEqual(r.mail, 'Maya Patel');
    assert.strictEqual(r.possible, 'Maya Patel', 'a first name is shown as a possible match'); assert.strictEqual(r.possibleExact, null, 'an exact name is not a "possible" match');
    assert.strictEqual(r.cnFirst, '__keep'); assert.strictEqual(r.cnFull, 'Maya Patel');
    assert.deepStrictEqual(r.st.slice(0, 2), ['Needs mapping', 'Needs mapping'], 'an unknown or blank status is not turned into To Do'); assert.notStrictEqual(r.st[2], 'Needs mapping'); assert.notStrictEqual(r.st[3], 'Needs mapping');
    assert.deepStrictEqual(r.ty.slice(0, 2), ['Needs mapping', 'Needs mapping'], 'an unknown or blank type is not turned into Task'); assert.notStrictEqual(r.ty[2], 'Needs mapping'); assert.notStrictEqual(r.ty[3], 'Needs mapping');
    assert.strictEqual(r.risks.length, 1, 'only the risk with real content is saved'); assert.strictEqual(r.risks[0].risk, 'Vendor delay'); assert.strictEqual(r.risks[0].probability, ''); assert.strictEqual(r.risks[0].impact, '');
    assert.strictEqual(r.budget.length, 0, 'no "Budget line" row'); assert.strictEqual(r.ms, 2, 'no "Milestone" row'); assert.strictEqual(r.team, 2, 'no "To be named" person'); assert.strictEqual((r.gates || []).length, 0, 'no "Gate" row');
    assert.strictEqual(r.meth, 'unset', 'no silent Hybrid'); assert.strictEqual(r.blank, '');
    assert.deepStrictEqual(errors, []);
  });
});

test('A. the built app has no default Medium rating, no mail-domain email and no Hybrid fall-back left', { skip: !chromium }, () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8').replace(/\r/g, '');
  assert.ok(!/risk:"",probability:"Medium",impact:"Medium"/.test(html), 'the New risk form starts unrated');
  assert.ok(!/"@"\+mailDomain\(\)/.test(html), 'the Add person form is not pre-filled with a mail domain');
  assert.ok(!/methodology\|\|"Hybrid"/.test(html), 'no silent Hybrid');
});

test('A. a stand-in AI that invents a budget, a person, an email, a risk rating and an approver: nothing invented is saved', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(SETUP);
    const r = await page.evaluate(async () => {
      const ask = async (key, kind, reply) => { window.__hostSample = async () => ({ text: JSON.stringify(reply) }); const p = PROMPTS[key] + (kind ? '\n\nMISSING ITEM: x\nKIND: ' + kind + '\n' : '') + '\n\nCHARTER TEXT:\nThe project runs 2027-01-04 to 2027-09-30.'; return (await callAgent(key, 'none', p, undefined, new AbortController())).out; };
      const o = {};
      o.draft = await ask('charterdraft', '', { charter_markdown: '# x', have: [], missing: [], ready: false, readiness_note: '', assumptions: [], sponsor: 'Dana Boss', approvers: ['Dana Boss'],
        needs: { summary: 's', roles: [{ role: 'Engineer', discipline: 'Eng', count: 6, allocation: 'full time', why: 'w', supports: 'D1' }], skills: [], resources: [], timeline: { estimate: '5 months', phases: [], why: '' }, budget: { estimate: 250000, buffer_pct: 15, total_with_buffer: 287500, breakdown: [{ category: 'Labor', amount: 180000 }], why: '' } } });
      o.staff = await ask('staffplan', '', { summary: 's', roles: [{ role: 'Engineer', discipline: 'Eng', count: 4, allocation: 'full', when: 'build', why: 'w', in_charter: 'Jordan Fake', supports: 'D1' }], skills: [], gaps: [], assumptions: [] });
      o.budget = await ask('gapfill', 'Budget', { rows: [{ category: 'Streaming CDN', amount: 90000, note: 'n' }], note: 'n' });
      o.team = await ask('gapfill', 'Team & staffing', { rows: [{ name: 'Jordan Fake', role: 'Engineer', group: 'Eng', email: 'jordan@streamly.test' }, { name: 'Maya Patel', role: 'Product owner', group: 'Product', email: 'maya@invented.test' }], note: 'n' });
      o.risks = await ask('gapfill', 'Risks', { rows: [{ risk: 'CDN outage', probability: 'High', impact: 'High', owner: 'Jordan Fake', mitigation: 'm' }], note: 'n' });
      o.gates = await ask('gapfill', 'Gate reviews', { rows: [{ name: 'Beta gate', due: '2027-05-15', approver: 'Dana Boss', criteria: 'c' }], note: 'n' });
      o.dates = await ask('gapfill', 'Dates & timeline', { start: '2027-01-04', end: '2027-12-31', go_live: '2027-11-01', note: 'n' });
      o.scope = await ask('gapfill', 'Scope', { rows: [{ name: 'Offline downloads', type: 'In scope', description: 'd' }], note: 'n' });
      o.success = await ask('gapfill', 'Success measures', { rows: [{ measure: 'Daily viewers', target: '1,000,000', how: 'h' }], note: 'n' });
      o.gate = await ask('gateplan', '', { gates: [{ name: 'Beta gate', anchor: 'M1', due: '2027-04-30', approver: 'Dana Boss', unlocks: 'u', criteria: [], supports: 'M1' }] });
      o.wbs = await ask('wbsplan', '', { summary: 's', epics: [{ id: 'E1', name: 'Streaming playback', supports: 'D1' }], stories: [{ id: 'S1', epic: 'E1', summary: 'Stream playback controls', supports: 'D1', owner: 'Jordan Fake' }], tasks: [{ id: 'T1', story: 'S1', summary: 'Stream player', owner: 'Jordan Fake', start: '2027-02-01', end: '2027-02-05', estimate_hrs: 8 }], questions: [] });
      o.risk = await ask('riskscan', '', { risks: [{ title: 'r', why: 'w', evidence: [{ ref: 'D1' }], probability: 'High', impact: 'High', owner: 'Jordan Fake' }] });
      /* nothing invented reaches the saved project */
      const d = JSON.parse(JSON.stringify(dataset.data));
      for (const [kind, out] of [['budget', o.budget], ['team', o.team], ['risks', o.risks], ['gates', o.gates], ['success', o.success]]) gapApply(d, { id: 'g_' + kind, kind }, { kind, data: { rows: out.rows || [] }, source: 'ai' });
      o.saved = { budget: d.budget, team: d.team.map(p => [p.name, p.email]), risks: d.risks, gates: d.gate_reviews };
      return o; });
    const j = x => JSON.stringify(x);
    assert.ok(!('budget' in r.draft.needs) && !('timeline' in r.draft.needs) && !('sponsor' in r.draft) && !('approvers' in r.draft), 'budget, timeline, sponsor and approvers are left out');
    assert.ok(r.draft.needs.roles.every(x => !('count' in x)), 'no head-counts'); assert.ok(r.draft.questions_for_sponsor.length >= 3, 'they are listed under Questions for the sponsor: ' + r.draft.questions_for_sponsor.length);
    assert.ok(r.staff.roles.every(x => !('count' in x) && x.in_charter === ''), 'no head-count and no person named in a role');
    assert.strictEqual(r.budget.rows[0].amount, '', 'no budget amount'); assert.ok(r.budget.questions_for_sponsor.some(q => /Streaming CDN/.test(q)));
    assert.deepStrictEqual(r.team.rows.map(x => x.name), ['Maya Patel'], 'a person who is not on the team is not added'); assert.ok(r.team.rows.every(x => !('email' in x)), 'no email from the AI');
    assert.ok(!r.risks.rows[0].probability, 'no risk rating'); assert.ok(!r.risks.rows[0].impact, 'no risk rating'); assert.ok(!r.risks.rows[0].owner, 'no invented owner');
    assert.ok(!r.gates.rows[0].approver, 'no approver'); assert.ok(!r.gates.rows[0].due, 'a date that is not in the source is not set');
    assert.ok(!r.dates.end && !r.dates.go_live, 'no end or go-live date from the AI'); assert.strictEqual(r.dates.start, '2027-01-04', 'a date the charter states stays');
    assert.strictEqual((r.scope.rows || []).length, 0, 'scope in or out is not set by the AI'); assert.ok(r.scope.questions_for_sponsor.some(q => /Offline downloads/.test(q)));
    assert.strictEqual(r.success.rows[0].target, '', 'no success target');
    assert.ok(!r.gate.gates[0].approver, 'no gate approver'); assert.ok(r.wbs.tasks.every(t => !t.owner) && r.wbs.stories.every(s => !s.owner), 'no WBS owner');
    assert.ok(r.risk.risks.every(x => !x.probability && !x.impact && !x.owner), 'no rating or owner on an AI risk');
    assert.deepStrictEqual(r.saved.budget.map(b => b.budget || b.amount || 0).filter(Boolean), [], 'no amount saved'); assert.ok(r.saved.team.every(([n, e]) => n !== 'Jordan Fake' && e !== 'jordan@streamly.test'), 'no invented person or email saved');
    assert.ok(r.saved.risks.every(x => !x.probability && !x.impact && !x.owner)); assert.ok(r.saved.gates.every(g => !g.approver));
    assert.deepStrictEqual(errors, []);
  });
});

test('B. streaming-app charter: a stand-in AI returns good streaming items, generic app items, one out-of-scope item and one date outside the term: only the good items pass', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(SETUP);
    const r = await page.evaluate(async () => {
      const reply = { summary: 'AI plan', questions: [],
        epics: [{ id: 'E1', name: 'Streaming playback service', supports: 'D1' }, { id: 'E2', name: 'Generic mobile app setup' }, { id: 'E3', name: 'Linux desktop client', supports: 'OS1' }, { id: 'E4', name: 'Account sign-up and billing', supports: 'D99' }],
        stories: [{ id: 'S1', epic: 'E1', summary: 'Build adaptive bitrate streaming pipeline', supports: 'R1' }, { id: 'S2', epic: 'E1', summary: 'Set up CI/CD pipeline' }, { id: 'S3', epic: 'E1', summary: 'Live stream catalogue and playback controls', supports: 'D1' },
          { id: 'S4', epic: 'E1', summary: 'Stream a late premiere event', supports: 'D1', start: '2028-02-01', end: '2028-02-10' }, { id: 'S5', epic: 'E2', summary: 'Generic dashboard', supports: 'D1' }, { id: 'S6', epic: 'E3', summary: 'Linux package build', supports: 'D1' }],
        tasks: [{ id: 'T1', story: 'S1', summary: 'Encode renditions', start: '2027-02-01', end: '2027-02-05', estimate_hrs: 8 }, { id: 'T2', story: 'S1', summary: 'Late encode', start: '2028-03-01', end: '2028-03-04', estimate_hrs: 8 }, { id: 'T3', story: 'S2', summary: 'Pipeline config', start: '2027-02-01', end: '2027-02-02', estimate_hrs: 2 }, { id: 'T4', story: 'S3', summary: 'Playback controls', start: '2027-03-01', end: '2027-03-04', estimate_hrs: 8 }] };
      window.__hostSample = async () => ({ text: JSON.stringify(reply) });
      const out = (await callAgent('wbsplan', 'none', PROMPTS.wbsplan + '\n\nPROJECT (JSON):\n{}', undefined, new AbortController())).out;
      const o = { epics: out.epics.map(x => x.id), stories: out.stories.map(x => x.id), tasks: out.tasks.map(x => x.id), rej: out._nog.rejected.map(x => [x.text, x.why]) };
      wbPersist = function () {}; splApply(out, '', 'ai'); o.docE = spEpics().map(x => x.name); o.docS = spStories().map(x => x.summary); o.docT = spTasks().length;
      o.label = nogLabel(spStories()[0]); o.supports = spStories().map(s => s.ai.supports.join());
      document.body.insertAdjacentHTML('beforeend', '<button id="acc" data-cvacc="story|' + spStories()[0].id + '">Accept</button>'); document.getElementById('acc').click();
      o.after = nogLabel(spStories()[0]); o.other = nogLabel(spStories()[1]); o.pm = pmName(); o.today = todayISO();
      return o; });
    assert.deepStrictEqual(r.epics, ['E1'], 'only the streaming epic passes: ' + JSON.stringify(r.rej)); assert.deepStrictEqual(r.stories, ['S1', 'S2', 'S3'], 'a plain work package under a kept charter deliverable is part of it'); assert.deepStrictEqual(r.tasks, ['T1', 'T3', 'T4']);
    const why = Object.fromEntries(r.rej); assert.match(why['Generic mobile app setup'], /no link to a project fact/); assert.match(why['Linux desktop client'], /out-of-scope/); assert.match(why['Account sign-up and billing'], /D99, which isn't in this project/);
    assert.ok(!why['Set up CI/CD pipeline'], 'kept: its deliverable is kept'); assert.match(why['Stream a late premiere event'], /outside the project term/); assert.match(why['Late encode'], /outside the project term/);
    assert.deepStrictEqual(r.docE, ['Streaming playback service']); assert.strictEqual(r.docT, 3); assert.deepStrictEqual(r.supports, ['R1', 'D1', 'D1']);
    assert.strictEqual(r.label, 'Suggested \u00b7 supports R1', 'the label names the fact it supports'); assert.ok(/^Suggested/.test(r.other));
    assert.strictEqual(r.after, 'AI, accepted by ' + r.pm + ' on ' + r.today, 'accepted: who and when');
    assert.deepStrictEqual(errors, []);
  });
});

test('B. network, tree, timeline and hierarchy all read the one WBS record: same items, IDs and counts', { skip: !chromium }, async () => {
  const b64 = fs.readFileSync(path.join(FX, 'warrenville-charter.docx')).toString('base64');
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const r = await page.evaluate(async b64 => {
      const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], 'warrenville-charter.docx'));
      window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), 'warrenville-charter.docx'); dataset = { data: d };
      try { await sxLoad(); } catch (e) {} wbPersist = function () {}; await wbLoadPlan(); const dv = document.createElement('div'); dv.id = 'v-wbs'; document.body.appendChild(dv); spl.pid = curPid(); wbsRender(); await new Promise(ok => setTimeout(ok, 800));
      { const add = spStories().map((st, i) => { const d0 = new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10), d1 = new Date(Date.UTC(2027, 2, 3 + i)).toISOString().slice(0, 10); return { id: 'T' + (i + 1), summary: 'Task for ' + st.summary, owner: '', story: st.id, start: d0, end: d1, estimate_hrs: 8, depends_on: i && i % 5 ? ['T' + i] : [], sprint: '', jira: '' }; }); spl.doc.tasks = add; wbsRender(); await new Promise(ok => setTimeout(ok, 500)); }
      const rec = { E: spEpics().map(x => x.id), S: spStories().map(x => x.id), T: spTasks().filter(t => String(t.summary || '').trim()).map(t => t.id), dated: spTasks().filter(t => String(t.summary || '').trim() && v33isD(t.start) && v33isD(t.end)).map(t => t.id) };
      const all = [...rec.E, ...rec.S, ...rec.T], seen = {}; for (const v of ['grid', 'tree', 'gantt', 'network', 'networkT']) { wbsV.view = v === 'networkT' ? 'network' : v; if (v === 'network') NWV.act = false; if (v === 'networkT') NWV.act = true; wbsRender(); await new Promise(ok => setTimeout(ok, 500)); const el = document.getElementById('v-wbs'), html = el.innerHTML, txt = el.textContent;
        seen[v] = { html: html.length, ids: all.filter(id => html.includes(id)), names: spStories().filter(s => txt.includes(String(s.summary).trim().slice(0, 14))).length }; }
      /* the model each view draws from */
      const nwT = nwModel(true).map(i => i.id), nwS = nwModel(false).map(i => i.id), codes = Object.keys(wbCodes());
      return { rec, seen, nwT, nwS, codes }; }, b64);
    assert.strictEqual(r.rec.E.length, 8); assert.strictEqual(r.rec.S.length, 43);
    for (const v of ['grid', 'tree', 'gantt', 'network']) assert.ok(r.seen[v].html > 500, v + ' view drew something');
    for (const v of ['grid', 'tree', 'gantt', 'network', 'networkT']) { const want = v === 'networkT' ? r.rec.T : v === 'network' ? r.rec.S : [...r.rec.S, ...r.rec.T]; assert.strictEqual(r.rec.T.length, 43, 'the record has 43 sub-tasks'); const miss = want.filter(id => !r.seen[v].ids.includes(id)); assert.deepStrictEqual(miss.slice(0, 5), [], v + ' view is missing items of the record (' + miss.length + ' of ' + want.length + ')'); }
    const sum = a => a.length; assert.strictEqual(sum(r.codes), r.rec.E.length + r.rec.S.length + r.rec.T.length, 'the WBS codes (shared by all views) cover exactly the record: ' + r.codes.length);
    assert.deepStrictEqual([...r.nwT].sort(), [...(r.rec.T.length ? r.rec.T : r.rec.S)].sort(), 'the network (sub-tasks) has exactly the record\'s sub-tasks'); assert.deepStrictEqual([...r.nwS].sort(), [...r.rec.S].sort(), 'the network (work packages) has exactly the record\'s work packages');
    assert.ok(r.seen.gantt.names > 0 && r.seen.network.html > 500);
    assert.deepStrictEqual(errors, []);
  });
});
