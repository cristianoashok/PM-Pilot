'use strict';
/* Plain text of a .docx, line by line, the same way every time: a paragraph is a line, a table row is one line with every cell joined by " | ", in its position (empty cells and repeated values kept; a merged cell once), nested tables are read through. */
const zlib = require('zlib');
function unzipEntry(buf, name) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error('not a zip');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) { const method = buf.readUInt16LE(p + 10), csz = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42), fn = buf.toString('utf8', p + 46, p + 46 + nl);
    if (fn === name) { const l2 = buf.readUInt16LE(lo + 26), x2 = buf.readUInt16LE(lo + 28), ds = lo + 30 + l2 + x2, data = buf.subarray(ds, ds + csz); return method === 0 ? data : zlib.inflateRawSync(data); }
    p += 46 + nl + xl + cl; }
  throw new Error('missing ' + name);
}
const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/* tiny XML walk: returns the children of w:body as a tree of {t,c,x} */
function parse(xml) { const root = { t: 'root', c: [] }, st = [root]; const re = /<(\/?)(w:(?:p|tbl|tr|tc|t|tab|br|body)|w:drawing)(\s[^>]*?)?(\/?)>|([^<]+)/g; let m;
  while ((m = re.exec(xml))) { if (m[5] !== undefined) { const top = st[st.length - 1]; if (top.t === 'w:t') top.x += m[5]; continue; }
    const close = m[1] === '/', tag = m[2], self = m[4] === '/'; if (close) { if (st.length > 1 && st[st.length - 1].t === tag) st.pop(); continue; }
    const node = { t: tag, c: [], x: '' }; st[st.length - 1].c.push(node); if (!self) st.push(node); }
  return root; }
const ptext = p => { let s = ''; (function w(n) { n.c.forEach(k => { if (k.t === 'w:t') s += dec(k.x); else if (k.t === 'w:tab') s += ' '; else if (k.t === 'w:br') s += ' '; else if (k.t !== 'w:tbl') w(k); }); })(p); return s; };
function lines(node, out) { node.c.forEach(k => { if (k.t === 'w:p') { const t = ptext(k).replace(/\s+/g, ' ').trim(); if (t) out.push(t); }
  else if (k.t === 'w:tbl') k.c.filter(r => r.t === 'w:tr').forEach(r => { const cells = []; r.c.filter(c => c.t === 'w:tc').forEach(c => { const sub = []; lines(c, sub); cells.push(sub.join(' / ')); }); /* every cell stays in its position: empty cells and repeated values are kept; a merged cell is one cell */ if (cells.some(c => c.trim())) out.push(cells.join(' | ')); });
  else if (k.t === 'w:body') lines(k, out); }); return out; }
module.exports = buf => { const xml = unzipEntry(buf, 'word/document.xml').toString('utf8'); const out = []; lines(parse(xml), out); return out; };
