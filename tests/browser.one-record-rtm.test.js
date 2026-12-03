'use strict';
/* One record, several views: the Requirements (RTM) tab reads the charter's requirements, with links from the requirements table and from the "Linked requirements" lines. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, cellDiff } = require('./charter-screens');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('Requirements show the charter record (' + file + ')', { skip: !chromium }, async () => {
  const r = await screenRun(file, 'rtm', 'setup');
  assert.deepStrictEqual(r.audit, [], 'the Requirements tab agrees with the charter');
  assert.deepStrictEqual(r.counts.filter(c => c.screen === 'Requirements').map(c => c.what + ' ' + c.shown + ' of ' + c.charter).slice(0, 2), ['requirements 23 of 23', 'Requirement, Source, Verification method and Pass criterion cells 92 of 92']);
  const L = r.counts.find(c => c.screen === 'Requirements' && /links/.test(c.what)); assert.strictEqual(L.shown, L.charter); assert.ok(L.charter >= 23);
  ['R8', 'R9', 'R22'].forEach(x => assert.ok(r.setup.d8.includes(x), 'D8 links ' + x + ': ' + r.setup.d8)); assert.deepStrictEqual(r.setup.d8, ['R22', 'R8', 'R9'].sort(), 'D8 = R8, R9, R22 as the Linked requirements line says');
  assert.deepStrictEqual(r.setup.d10, ['R10', 'R2'].sort()); assert.deepStrictEqual(r.setup.d12, ['R10', 'R22'].sort());
  assert.ok(r.setup.multi >= 3, 'a requirement can link to several deliverables'); assert.ok(r.setup.r1.ref && r.setup.r1.ver.method && r.setup.r1.ver.criterion, 'Source, Verification method and Pass criterion are filled');
  assert.ok(r.setup.broken.some(x => /Requirements: R3: verification method is empty/.test(x)) && r.setup.broken.some(x => /R4: requirement is a copy/.test(x)) && r.setup.broken.some(x => /R9 is not linked to D\d+/.test(x)), r.setup.broken.join(' | ')); assert.deepStrictEqual(r.errors, []);
});
test('Requirements: an edit on the tab changes only that cell of the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'rtm', 'edit'), cd = cellDiff(r.before, r.after);
  assert.strictEqual(r.clean, 0); assert.ok(cd); assert.strictEqual(cd.length, 3, JSON.stringify(cd.map(c => c.slice(1))));
  const to = cd.map(c => c[3]); assert.ok(to.includes('Pass criterion changed on the Requirements tab') && to.includes('2017 Add. #2 Q9.9') && to.some(x => /^D5, /.test(x) || /D5/.test(x)), to.join(' | '));
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one');
  assert.ok(r.changes.some(x => /Changed requirement: R5: pass criterion/.test(x)) && r.changes.some(x => /Changed requirement: R10: deliverables/.test(x)), r.changes.join(' | '));
  assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
