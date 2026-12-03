'use strict';
/* One record, several views: Team (People and roles) and RACI read the charter's tables, cell for cell. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, lineDiff, cellDiff } = require('./charter-screens');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('Team and RACI show the charter record (' + file + ')', { skip: !chromium }, async () => {
  const r = await screenRun(file, 'team', 'setup');
  assert.deepStrictEqual(r.audit, [], 'Team and RACI agree with the charter');
  assert.deepStrictEqual(r.counts.filter(c => /^(Team|RACI)$/.test(c.screen)).map(c => c.screen + ' ' + c.what + ' ' + c.shown + ' of ' + c.charter), ['Team people with their authority and time 15 of 15', 'RACI rows 13 of 13', 'RACI cells (empty ones included) 104 of 104']);
  assert.strictEqual(r.setup.raci, 13); assert.strictEqual(r.setup.gov, 0, 'no made-up governance rows next to the charter RACI'); assert.ok(r.setup.cols.includes('Steering Committee') && r.setup.cols.includes('Finance Director'));
  assert.ok(r.setup.bad.every(Boolean), 'every person has a decision authority');
  assert.ok(r.setup.broken.some(x => /Team: .*decision authority differs or is empty/.test(x)) && r.setup.broken.some(x => /RACI: .* \/ Finance Director: I, the charter says/.test(x)), r.setup.broken.join(' | '));
  assert.deepStrictEqual(r.errors, []);
});
test('Team and RACI: an edit on the screen changes only that cell of the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'team', 'edit');
  const cd = cellDiff(r.before, r.after); assert.strictEqual(r.clean, 0); assert.strictEqual(r.edit.was, 'R');
  assert.strictEqual(cd.length, 3, 'exactly three cells change: ' + JSON.stringify(cd.map(c => c.slice(1))));
  assert.deepStrictEqual(cd.map(c => c[3]).sort(), ['10–12 h/week', 'Business owner; finance lead (changed)', 'C'].sort());
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one');
  assert.ok(r.changes.some(x => /Changed RACI: Business blueprint and gap-fit \/ Finance Director: R → C/.test(x)) && r.changes.some(x => /Changed team member: Finance Director: role/.test(x)), r.changes.join(' | '));
  assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
