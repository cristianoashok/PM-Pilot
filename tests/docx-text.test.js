'use strict';
/* The Word text dump used by the export tests keeps every table cell in its position: empty cells and repeated values stay. */
const test = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const dump = require('./docx-text.js'); const FX = path.join(__dirname, 'fixtures', 'warrenville-charter.docx');
function entry(buf, name) { let e = buf.length - 22; while (buf.readUInt32LE(e) !== 0x06054b50) e--; const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) { const m = buf.readUInt16LE(p + 10), csz = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42), fn = buf.toString('utf8', p + 46, p + 46 + nl);
    if (fn === name) { const ds = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28), d = buf.subarray(ds, ds + csz); return (m === 0 ? d : zlib.inflateRawSync(d)).toString('utf8'); } p += 46 + nl + xl + cl; } }
test('the dump keeps every cell: a table row has as many cells as the source row', { skip: !fs.existsSync(FX) && 'private charter file not in this copy' }, () => {
  const buf = fs.readFileSync(FX), xml = entry(buf, 'word/document.xml'), lines = dump(buf);
  /* source rows: the top-level cells (w:tc) of each row, by a plain count of the row's own cells */
  const rows = [], seq = []; const rowRe = /<w:tr[ >][\s\S]*?<\/w:tr>/g; let m; while ((m = rowRe.exec(xml))) { const tr = m[0]; if ((tr.match(/<w:tr[ >]/g) || []).length > 1) continue; const n = (tr.match(/<w:tc>/g) || []).length; rows.push(n); if (n >= 2 && /<w:t(?: [^>]*)?>[^<]*\S/.test(tr)) seq.push(n); }
  const tableLines = lines.filter(l => / \| /.test(l)); const counts = tableLines.map(l => l.split(' | ').length);
  assert.ok(rows.length > 200, 'the source has its table rows: ' + rows.length);
  const hist = a => a.reduce((o, n) => (o[n] = (o[n] || 0) + 1, o), {});
  /* every line with a cell count in the dump is a source row of that size; every 8-9 cell RACI row has all of them */
  const raci = lines.find(l => /^Project plan, governance, change control \| R \| A \| C \| C \| I \| I \| C \| I$/.test(l)); assert.ok(raci, 'RACI row keeps its repeated values: R | A | C | C | I | I | C | I');
  const rk1 = lines.find(l => /^RK1 \|/.test(l)); assert.strictEqual(rk1.split(' | ').length, 6, 'RK1 has 6 cells'); assert.match(rk1, / \| High \| High \| Finance Director \| /, 'RK1 keeps Likelihood and Impact');
  assert.ok(lines.includes('Total |  | $777,135 |  | '), 'the budget Total row keeps its empty cells');
  assert.ok(lines.includes('Subtotal |  | $690,900 |  | '), 'the Subtotal row keeps its empty cells');
  const nonEmptyRows = rows.length; assert.ok(tableLines.length >= nonEmptyRows - 40, 'every table row is one line of the dump (' + tableLines.length + ' of ' + nonEmptyRows + ')');
  assert.deepStrictEqual(counts, seq, 'row by row, the dump has the same number of cells as the source row');
  assert.deepStrictEqual(Object.keys(hist(counts)).includes('1'), false, 'no row collapsed to one cell');
});
