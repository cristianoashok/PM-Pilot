'use strict';
/* WBS: one AI call per charter deliverable. One answer for the whole project ran long and came back cut off or empty
   ("it returned 0 deliverables"); each deliverable is now its own call and the plan is put together by code.
   A stand-in AI answers each call for the deliverable the call names. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage } = require('./charter-helpers');

const SETUP = () => {
  window.pmpMe.ai = true; return aiSetProject('full', 't').then(() => {
    dataset = { data: { overview: { Project: 'Streamly' }, team: [{ name: 'Maya Patel', role: 'Product owner', group: 'Product', email: '' }],
      epics: [{ key: 'D1', summary: 'Live video streaming platform' }, { key: 'D2', summary: 'Subscriber accounts and billing' }, { key: 'D3', summary: 'Content catalogue' }],
      milestones: [{ id: 'M1', milestone: 'Public launch', due: '2027-08-31', owner: '' }], sprints: [], budget: [], risks: [], gate_reviews: [],
      meta: { project_start: '2027-01-04', project_end: '2027-09-30' } } };
    SX.S = sxBlank(); SX.R = rtBlank(); SX.loaded = true; SX.pid = curPid(); });
};

test('Generate plans each charter deliverable in its own AI call and puts the plan together', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(SETUP);
    const r = await page.evaluate(async () => {
      const calls = [];
      window.__hostSample = async (...args) => {
        const text = JSON.stringify(args); const m = text.match(/this call plans one deliverable only[^D]*?(D\d)/i); const k = m ? m[1] : 'whole'; calls.push(k);
        const name = { D1: 'Live video streaming platform', D2: 'Subscriber accounts and billing', D3: 'Content catalogue' }[k];
        if (k === 'D3') return { text: '{}' }; /* nothing usable for one deliverable: it is named, the rest is kept */
        const out = { summary: '', questions: [], epics: [{ id: 'E1', name, scope_key: k, supports: k }],
          stories: [{ id: 'S1', epic: 'E1', summary: name + ': design', supports: k }, { id: 'S2', epic: 'E1', summary: name + ': build', supports: k }],
          tasks: k === 'D1' ? [{ id: 'T1', story: 'S1', summary: 'Sketch the screens', start: '2027-02-01', end: '2027-02-03', estimate_hrs: 6 }] : [] };
        return { text: JSON.stringify(out) }; };
      wbPersist = function () {};
      await splWbs();
      return { calls: calls.slice().sort(), epics: spEpics().map(e => e.name), stories: spStories().map(s => s.summary), detailLater: spStories().filter(s => s.to_detail).map(s => s.summary), tasks: spTasks().map(t => t.summary), msg: spl.msg, busy: spl.busy };
    });
    assert.deepStrictEqual(r.calls, ['D1', 'D2', 'D3'], 'one call per deliverable, none for the whole project');
    assert.deepStrictEqual(r.epics, ['Live video streaming platform', 'Subscriber accounts and billing']);
    assert.strictEqual(r.stories.length, 4, JSON.stringify(r));
    assert.deepStrictEqual(r.tasks, ['Sketch the screens']);
    assert.ok(r.detailLater.includes('Subscriber accounts and billing: design'), 'a work package that came back without sub-tasks is kept, to be detailed later');
    assert.match(r.msg, /Planned 2 of 3 deliverables/); assert.match(r.msg, /Content catalogue/, 'the deliverable that was not planned is named');
    assert.strictEqual(r.busy, false);
    assert.deepStrictEqual(errors, []);
  });
});
