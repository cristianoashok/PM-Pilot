'use strict';
/* "Kept for other screens" and Document notes: code reads whole sections and table columns with the shared synonym list (no names), keeps their exact text
   and source, and only charter blocks can stop the import. Reports charter waiting / kept per destination / document notes on every test charter. */
const test = require('node:test'); const assert = require('node:assert');
const { chromium, withPage, fs, path } = require('./charter-helpers');
const FX = path.join(__dirname, 'fixtures');
const FILES = ['warrenville-charter.docx', 'warrenville-charter.pdf', 'layout-harbor-bridge.docx', 'layout-riverside-clinic.pdf', 'layout-lakeside-library.docx'];
const read = f => page => page.evaluate(async ([b64, f]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const text = await fileText(new File([u], f)); const P = blkPlaceAll(text.trim(), { file: f }); const before = P.ledger.map(e => e.text).join('\n');
  const changed = P.ledger.filter(e => e.state === 'kept' && !(e.dest && e.how && e.loc)).length; return { c: P.counts, changed, texts: before.length }; }, [fs.readFileSync(path.join(FX, f)).toString('base64'), f]);
test('kept and notes: every test charter leaves no charter block waiting', { skip: !chromium }, async () => {
  const report = {};
  await withPage(async page => { for (const f of FILES) { const r = await read(f)(page); report[f] = { blocks: r.c.blocks, charterWaiting: r.c.waiting, kept: r.c.keptBy, documentNotes: r.c.docNotes }; assert.strictEqual(r.c.waiting, 0, f + ' charter waiting'); assert.strictEqual(r.changed, 0, f + ': every kept block names its screen, rule and source'); } });
  console.log(JSON.stringify(report, null, 1));
  assert.ok(report['warrenville-charter.docx'].kept['Scope statement'] > 0 && report['warrenville-charter.docx'].kept['RTM'] > 0 && report['warrenville-charter.docx'].kept['Team / RACI'] > 0 && report['warrenville-charter.docx'].kept['Planning & WBS'] > 0 && report['warrenville-charter.docx'].kept['Reports / Communication'] > 0);
  const lk = report['layout-lakeside-library.docx'].kept; assert.ok(lk['Scope statement'] >= 8 && lk['RTM'] >= 4 && lk['Reports / Communication'] >= 4, 'unseen charter: sections found by heading and columns only');
  assert.ok(report['layout-lakeside-library.docx'].documentNotes >= 1, 'unseen charter: document note found');
});
