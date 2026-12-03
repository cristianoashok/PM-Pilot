'use strict';
/* After a PM edit, the source-line check excuses only the edited value; it does not switch off.
   Edit one cell: the export still passes. Edit one cell and delete an unrelated line: the check fails on that line. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium } = require('./charter-helpers'); const { screenRun } = require('./charter-screens');
test('line check after an edit: the edited cell is excused, a deleted unrelated line fails', { skip: !chromium }, async () => {
  const r = await screenRun('warrenville-charter.docx', 'negEdit', 'setup'), o = r.setup;
  assert.deepStrictEqual(r.errors.filter(e => !/This path is not available/.test(e)), []); /* the save door is not running in the test page */
  for (const f of ['docx', 'pdf']) {
    assert.strictEqual(o.editOnly[f].ok, true, 'edit only (' + f + '): ' + o.editOnly[f].missing.join(' | '));
    assert.ok(o.editAndDrop.dropped, 'a paragraph was removed from the export');
    assert.strictEqual(o.editAndDrop[f].ok, false, 'edit + deleted line must fail (' + f + ')');
    assert.ok(o.editAndDrop[f].missing.some(m => /^(source\.line|kept\.)/.test(m)), f + ': ' + o.editAndDrop[f].missing.join(' | '));
    assert.ok(o.editAndDrop[f].missing.some(m => m.startsWith('source.line')), 'the source-line check itself caught it (' + f + '): ' + o.editAndDrop[f].missing.join(' | '));
  }
});
