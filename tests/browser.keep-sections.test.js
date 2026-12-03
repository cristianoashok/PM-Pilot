'use strict';
/* Source check: a whole source table or section that matches no field is kept in the charter as written ("Kept as charter section") and does not block the import.
   "Waiting" is only for single blocks that are truly unclear. One button keeps every waiting block as written. Fields have plain names. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures');
const OPEN = async (page, file) => page.evaluate(async ([b64, file]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], file, { type: /pdf$/.test(file) ? 'application/pdf' : '' }));
  window.pmpMe.ai = false; await aiSetProject('off', 't'); pjUp = { stage: 'guided', path: 'guided', text }; const d = buildFromCharter(aoBuildOut(aoFromText(text).F), file); window.__d = d; const cd = d.meta.cd, L = cd.ledger.blocks, C = scCounts(cd.ledger);
  const fields = [...new Set(L.filter(e => e.state === 'placed' && e.field).map(e => e.field))].map(scLabel);
  return { C, fields, kept: L.filter(e => e.type === 'cell' && e.how === 'Kept as charter section').length, tables: [...new Set(L.filter(e => e.type === 'cell' && e.how === 'Kept as charter section').map(e => e.table))].sort() }; }, [fs.readFileSync(path.join(FX, file)).toString('base64'), file]);

test('Luma with AI off: 0 waiting; the Prepared By, Version Control and Stakeholders tables are kept as charter sections; fields have plain names', { skip: !chromium }, async () => {
  await withPage(async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message)); const r = await OPEN(page, 'luma-charter.pdf');
    assert.strictEqual(r.C.waiting, 0, 'nothing waits'); assert.strictEqual(r.C.suggestedByAI, 0); assert.strictEqual(r.C.conflicts, 0); assert.strictEqual(r.kept, 18, '18 cells kept as written'); assert.deepStrictEqual(r.tables, [2, 3, 6]);
    assert.ok(r.fields.length > 5); assert.ok(r.fields.every(f => !/overview|continued|label/i.test(f) && /^[A-Z]/.test(f)), 'plain field names: ' + r.fields.join(' | '));
    for (const n of ['Project manager', 'Customers', 'References', 'Sponsors']) assert.ok(r.fields.includes(n), n + ' is in the field list: ' + r.fields.join(' | '));
    const b = await page.evaluate(() => { const d = window.__d, cd = d.meta.cd, L = cd.ledger.blocks, ids = L.filter(e => e.how === 'Kept as charter section').slice(0, 6).map(e => e.id);
      ids.forEach(id => scDecide(d, id, 'waiting')); const w = scCounts(cd.ledger).waiting; ids.forEach(id => scDecide(d, id, 'keepnotes')); const C = scCounts(cd.ledger); return { w, after: C.waiting, how: L.find(e => e.id === ids[0]).how, dest: L.find(e => e.id === ids[0]).dest }; });
    assert.ok(b.w >= 4, 'cells put back to waiting: ' + b.w); assert.strictEqual(b.after, 0, 'the bulk action keeps every waiting block as written'); assert.strictEqual(b.how, 'Kept as charter section'); assert.strictEqual(b.dest, 'Charter notes');
    assert.deepStrictEqual(errors, []);
  });
});
test('Warrenville with AI off stays at 0 waiting and nothing is kept as a section', { skip: !chromium }, async () => {
  await withPage(async page => { const r = await OPEN(page, 'warrenville-charter.docx'); assert.strictEqual(r.C.waiting, 0); assert.strictEqual(r.kept, 0); assert.ok(r.fields.every(f => !/overview|continued|label/i.test(f))); });
});
