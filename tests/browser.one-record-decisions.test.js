'use strict';
/* One record, several views: the Decisions tab shows the charter's change approval limits, cell for cell. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, cellDiff } = require('./charter-screens');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('Decisions show the charter change approval limits (' + file + ')', { skip: !chromium }, async () => {
  const r = await screenRun(file, 'limits', 'setup');
  assert.deepStrictEqual(r.audit, [], 'Decisions agree with the charter');
  assert.deepStrictEqual(r.counts.filter(c => c.screen === 'Decisions').map(c => c.what.split(' (')[0] + ' ' + c.shown + ' of ' + c.charter), ['change approval limits 4 of 4']);
  assert.ok(r.setup.card, 'the limits are on the Decisions tab'); assert.deepStrictEqual(r.setup.heads, ['Change', 'Approver']); assert.deepStrictEqual(r.setup.inputs, r.setup.rec); assert.strictEqual(r.setup.inputs.length, 8);
  const b = r.setup.broken.join(' | '); assert.ok(/limit 1: Change differs/.test(b) && /limit 2: Approver is empty/.test(b) && /limit 3 .* is missing/.test(b), b); assert.deepStrictEqual(r.setup.audit3, []); assert.strictEqual(r.setup.n, 4); assert.deepStrictEqual(r.errors, []);
});
test('Decisions: an edit on a change approval limit changes only that cell of the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'limits', 'edit'), cd = cellDiff(r.before, r.after);
  assert.strictEqual(r.clean, 0); assert.ok(cd); assert.strictEqual(cd.length, 2, JSON.stringify(cd.map(c => c.slice(1)))); assert.deepStrictEqual(cd.map(c => c[3]).sort(), ['Anything that raises the $777,135 total, or the contingency', 'Steering Committee']);
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one'); assert.strictEqual(r.changes.length, 2, r.changes.join(' | ')); assert.deepStrictEqual(r.audit2, []); assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
