'use strict';
/* One record, several views: the Reports tab shows the charter's communication plan, cell for cell. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, cellDiff } = require('./charter-screens');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('Reports show the charter communication plan (' + file + ')', { skip: !chromium }, async () => {
  const r = await screenRun(file, 'comm', 'setup');
  assert.deepStrictEqual(r.audit, [], 'Reports agree with the charter');
  assert.deepStrictEqual(r.counts.filter(c => c.screen === 'Reports').map(c => c.what.split(' (')[0] + ' ' + c.shown + ' of ' + c.charter), ['communication plan rows 8 of 8', 'communication plan cells 40 of 40']);
  assert.ok(r.setup.card, 'the plan is on the Reports tab'); assert.deepStrictEqual(r.setup.heads, ['Communication', 'Audience', 'Frequency', 'Owner', 'Format']);
  assert.strictEqual(r.setup.inputs.length, 40); assert.deepStrictEqual(r.setup.inputs, r.setup.rec, 'every cell on the screen is the charter cell');
  const b = r.setup.broken.join(' | '); assert.ok(/communication plan, Monthly status report: Frequency is empty/.test(b) && /communication plan: "Steering Committee meeting" is missing/.test(b) && /Owner differs from the charter|Format differs from the charter|Audience differs from the charter/.test(b), b);
  assert.strictEqual(r.setup.restored, 8); assert.deepStrictEqual(r.setup.audit3, []); assert.deepStrictEqual(r.errors, []);
});
test('Reports: an edit on the communication plan changes only that cell of the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'comm', 'edit'), cd = cellDiff(r.before, r.after);
  assert.strictEqual(r.clean, 0); assert.ok(cd); assert.strictEqual(cd.length, 3, JSON.stringify(cd.map(c => c.slice(1)))); assert.deepStrictEqual(cd.map(c => c[3]).sort(), ['Monthly, by the 3rd business day', 'Project sponsor', 'Staff updates (all hands)'].sort());
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one'); assert.strictEqual(r.changes.length, 3, r.changes.join(' | ')); assert.deepStrictEqual(r.audit2, []); assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
