'use strict';
/* One record, several views: Planning & WBS reads the charter's WBS area table (Delivers, Runs, Must finish by) and every level-2 work package. */
const test = require('node:test'); const assert = require('node:assert'); const { chromium, screenRun, cellDiff } = require('./charter-screens');
for (const file of ['warrenville-charter.docx', 'warrenville-charter.pdf']) test('Planning & WBS shows the charter record (' + file + ')', { skip: !chromium }, async () => {
  const r = await screenRun(file, 'wbs', 'setup');
  assert.deepStrictEqual(r.audit, [], 'Planning & WBS agrees with the charter');
  assert.deepStrictEqual(r.counts.filter(c => c.screen === 'Planning & WBS').map(c => c.what + ' ' + c.shown + ' of ' + c.charter), ['WBS areas 8 of 8', 'Delivers, Runs and Must finish by cells 24 of 24', 'level-2 work packages 43 of 43', 'deliverables covered by a WBS area 21 of 21']);
  assert.strictEqual(r.setup.areas, 8); assert.strictEqual(r.setup.pk, 43);
  assert.deepStrictEqual(r.setup.missingNames, [], 'every area is on the screen'); assert.deepStrictEqual(r.setup.missingPk, [], 'every level-2 work package is on the screen');
  r.setup.rows.forEach((t, i) => { const [dl, runs, by] = r.setup.rec[i]; dl.split(' ').forEach(x => assert.ok(t.includes(x), 'area ' + (i + 1) + ' shows ' + x + ': ' + t)); assert.ok(t.includes(runs) && t.includes(by), 'area ' + (i + 1) + ' shows Runs and Must finish by: ' + t); });
  const b = r.setup.broken.join(' | '); assert.ok(/area 1: Runs is empty/.test(b) && /area 3: Delivers is empty/.test(b) && /work package 2b: .*copy that differs/.test(b) && /work package 4a .* is missing/.test(b), b);
  assert.strictEqual(r.setup.restored, 43); assert.deepStrictEqual(r.setup.audit3, []); assert.deepStrictEqual(r.errors, []);
});
/* one edit on the screen is one cell in the charter. The one exception is the name of a WBS area: the charter prints it twice (in the WBS area table and as the heading of its work package list), so both must change or the charter would contradict itself. */
const ONE = { runs: ['Mar 29, 2027 – May 14, 2028'], by: ['M4, Mar 31, 2027'], delivers: ['D9, D10, D11'], package: [null], rename: ['5 Community Development and permits', 'Community Development and permits'] };
for (const [variant, want] of Object.entries(ONE)) test('Planning & WBS: one edit (' + variant + ') changes ' + want.length + ' cell' + (want.length > 1 ? 's' : '') + ' of the current charter; the baseline stays', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'wbs', 'edit', variant), cd = cellDiff(r.before, r.after);
  assert.strictEqual(r.clean, 0); assert.ok(cd, 'same number of lines'); assert.strictEqual(cd.length, want.length, JSON.stringify(cd.map(c => c.slice(1)))); cd.forEach((c, i) => assert.strictEqual(c[3], want[i] || r.edit.pk0 + ' (reviewed)'));
  assert.deepStrictEqual(cellDiff(r.before, r.orig), [], 'the baseline export is the signed one'); assert.strictEqual(r.changes.length, variant === 'rename' ? 2 : 1, r.changes.join(' | ')); assert.deepStrictEqual(r.audit2, []); assert.ok(r.rt.ok, r.rt.miss); assert.deepStrictEqual(r.errors, []);
});
/* "Generate plan" never replaces or repeats the charter's areas and work packages; what the AI adds sits under them as Suggested until accepted */
test('Generate plan keeps the charter 8 areas and 43 work packages and only adds Suggested items', { skip: !chromium }, async () => {
  const R = await screenRun('warrenville-charter.docx', 'plan', 'setup'), r = R.setup; assert.deepStrictEqual(R.errors, []);
  assert.deepStrictEqual(r.before, { areas: 8, pk: 43 }); assert.strictEqual(r.areas, 8); assert.strictEqual(r.pk, 43); assert.strictEqual(r.areas2, 8); assert.strictEqual(r.pk2, 43, 'a second Generate plan keeps them too');
  assert.strictEqual(r.dupIds, 0); assert.strictEqual(r.dupNames, 0, 'no area twice'); assert.strictEqual(r.dupPk, 0, 'no work package twice'); assert.ok(r.kept, 'the PM edits survive');
  assert.deepStrictEqual(r.sugS.sort(), ['New AI idea under area 1', 'Train the operators']); assert.deepStrictEqual(r.sugE, ['Training and handover']); assert.strictEqual(r.sugOnCharter, 0, 'charter items are never Suggested');
  assert.ok(/^wbp:1\./.test(r.t1), 'a task the AI put under a charter package stays under it'); assert.strictEqual(r.t2, 'New AI idea under area 1');
  assert.ok(r.pills >= 3 && r.accept >= 3, 'Suggested is shown with an Accept button'); assert.strictEqual(r.sugAfter, 1, 'accepting one clears only that one'); assert.deepStrictEqual(r.sug2, ['Second run idea']); assert.deepStrictEqual(r.audit, []);
});
/* the coverage checks follow the charter's own areas and work packages: Warrenville shows no false warning, and work the PM adds beyond the charter is still checked */
test('Planning coverage checks: Warrenville has 0 false scope warnings and extra work is still checked', { skip: !chromium }, async () => {
  const R = await screenRun('warrenville-charter.docx', 'cover', 'setup'), r = R.setup; assert.deepStrictEqual(R.errors, []);
  assert.strictEqual(r.total, 21, "counts the charter's deliverables D1 to D21, not the plan's DEL groups"); assert.strictEqual(r.covered, 21, '21 of 21 deliverables covered'); assert.strictEqual(r.outside, 0); assert.deepStrictEqual(r.notes, []); assert.strictEqual(r.scopeChecks, 0);
  assert.ok(!r.dom.some(x => /covered|outside/.test(x) && !/21 of 21/.test(x)), r.dom.join(' | '));
  assert.deepStrictEqual(r.addedNotes, ['none: “Zeta unrelated work” isn\'t linked to a charter scope line.'], 'work the PM adds is still checked'); assert.strictEqual(r.after, 0); assert.strictEqual(r.cov20, 20, 'taking D21 off every area leaves 20 of 21'); assert.strictEqual(r.note20.length, 1); assert.ok(/D21/.test(r.note20[0]), r.note20[0]);
});
