'use strict';
/* One record, several views: the Scope statement page reads the charter's deliverables, in scope, out of scope, constraints and assumptions. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, cellDiff } = require('./charter-screens');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('Scope statement shows the charter record (' + file + ')', { skip: !chromium }, async () => {
  const r = await screenRun(file, 'scope', 'setup');
  assert.deepStrictEqual(r.audit, [], 'the Scope statement agrees with the charter');
  assert.deepStrictEqual(r.counts.filter(c => c.screen === 'Scope statement').map(c => c.what + ' ' + c.shown + ' of ' + c.charter), ['deliverables (with owner, criteria, milestone, approver) 21 of 21', 'in scope 31 of 31', 'out of scope 12 of 12', 'constraints 8 of 8', 'assumptions 6 of 6']);
  assert.ok(r.setup.d5 && r.setup.d5.criteria.length === 1 && r.setup.d5.owner && r.setup.d5.milestone && r.setup.d5.approved_by, 'a deliverable carries owner, milestone, approver and its acceptance criterion');
  assert.ok(r.setup.broken.some(x => /Scope statement: exclusions: missing/.test(x)) && r.setup.broken.some(x => /is a copy that differs from the charter/.test(x)) && r.setup.broken.some(x => /acceptance criteria are empty/.test(x)), r.setup.broken.join(' | '));
  assert.strictEqual(r.setup.restored, 12, 'the page reads the record again each time it opens'); assert.deepStrictEqual(r.errors, []);
});
test('Scope statement: an edit on the page changes only that cell of the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'scope', 'edit'), cd = cellDiff(r.before, r.after);
  assert.strictEqual(r.clean, 0); assert.ok(cd, 'no line is added or lost'); assert.strictEqual(cd.length, 4, JSON.stringify(cd.map(c => c.slice(1))));
  assert.deepStrictEqual(cd.map(c => c[3]).sort(), ['All sections complete, reviewed by the Steering Committee and signed', 'Finance Director', 'The budget ceiling is $780,000, including contingency.', 'Training delivery by the CPM (changed on the Scope page)'].sort());
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one');
  assert.ok(r.changes.some(x => /Changed deliverable: D5 .*owner changed/.test(x)) && r.changes.some(x => /Changed deliverable: D2 .*acceptance criteria changed/.test(x)) && r.changes.some(x => /Changed scope item: .*Hands-on configuration/.test(x)), r.changes.join(' | '));
  assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
