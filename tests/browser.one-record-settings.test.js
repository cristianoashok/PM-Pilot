'use strict';
/* One record, several views: Project settings and Decisions read and edit the same change approval limits as the charter. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, cellDiff } = require('./charter-screens');
test('Project settings shows the charter change approval limits and the audit sees drift there', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'settings', 'setup');
  assert.deepStrictEqual(r.audit, [], 'Project settings agrees with the charter'); assert.deepStrictEqual(r.counts.filter(c => c.screen === 'Project settings').map(c => c.shown + ' of ' + c.charter), ['4 of 4']);
  r.setup.rec.forEach(x => assert.ok(r.setup.txt.includes(x), 'Project settings shows: ' + x));
  assert.ok(r.setup.broken.some(x => /Project settings: change approval limit 3 is not shown as the charter has it/.test(x)) && r.setup.broken.length === 1, r.setup.broken.join(' | ')); assert.deepStrictEqual(r.setup.audit3, []); assert.deepStrictEqual(r.errors, []);
});
test('Project settings: an edit there reaches Decisions and the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'settings', 'edit'), cd = cellDiff(r.before, r.after);
  assert.ok(r.edit.card.includes('Steering Committee') && r.edit.card.includes('Anything that raises the $777,135 total, or the contingency'), 'the Decisions card shows the edit: ' + r.edit.card.join(' | ')); assert.ok(r.edit.settings.includes('Anything that raises the $777,135 total, or the contingency'));
  assert.strictEqual(r.clean, 0); assert.ok(cd); assert.strictEqual(cd.length, 2, JSON.stringify(cd.map(c => c.slice(1)))); assert.deepStrictEqual(cd.map(c => c[3]).sort(), ['Anything that raises the $777,135 total, or the contingency', 'Steering Committee']);
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one'); assert.strictEqual(r.changes.length, 2, r.changes.join(' | ')); assert.deepStrictEqual(r.audit2, []); assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
