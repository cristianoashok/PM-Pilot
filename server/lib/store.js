'use strict';
/* A small document store with the same shape the app expects (paths like "project/scope" or "notes/<id>").
   Data lives in one JSON file, written atomically. Swap this module to use a real database. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(file) {
    this.file = file; this.docs = new Map(); this.rev = 1; this.timer = null;
    if (file && fs.existsSync(file)) {
      try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); Object.entries(o.docs || {}).forEach(([k, v]) => this.docs.set(k, v)); this.rev = o.rev || 1; }
      catch (e) { throw new Error('Could not read ' + file + ': ' + e.message); }
    }
  }
  static clean(p) {
    const s = String(p || '').split('/').filter(Boolean);
    if (!s.length || s.some(x => x === '.' || x === '..')) throw Object.assign(new Error('Bad path'), { status: 400 });
    return s.join('/');
  }
  _save() {
    if (!this.file) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 150);
  }
  flush() {
    if (!this.file) return;
    clearTimeout(this.timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ rev: this.rev, docs: Object.fromEntries(this.docs) }), { mode: 0o600 });
    fs.renameSync(tmp, this.file); try { fs.chmodSync(this.file, 0o600); } catch (e) { /* not supported on this system */ }
  }
  hasPrefix(pre) { pre = Store.clean(pre) + '/'; for (const k of this.docs.keys()) if (k.startsWith(pre)) return true; return false; }
  deletePrefix(pre, keep) { pre = Store.clean(pre) + '/'; let n = 0; for (const k of [...this.docs.keys()]) if (k.startsWith(pre) && !(keep && k.startsWith(pre + keep + '/'))) { this.docs.delete(k); n++; } if (n) { this.rev++; this._save(); } return n; }
  get(p) { p = Store.clean(p); const v = this.docs.get(p); return v === undefined ? { exists: false, id: p.split('/').pop(), data: null } : { exists: true, id: p.split('/').pop(), data: JSON.parse(JSON.stringify(v)) }; }
  set(p, data) { p = Store.clean(p); if (data === null || typeof data !== 'object' || Array.isArray(data)) throw Object.assign(new Error('A document must be an object'), { status: 400 }); this.docs.set(p, JSON.parse(JSON.stringify(data))); this.rev++; this._save(); return { id: p.split('/').pop() }; }
  update(p, patch) {
    p = Store.clean(p); const cur = this.docs.get(p); if (cur === undefined) throw Object.assign(new Error('No document to update'), { status: 404 });
    const next = JSON.parse(JSON.stringify(cur));
    Object.entries(patch || {}).forEach(([k, v]) => {
      const parts = k.split('.'); let o = next;
      parts.slice(0, -1).forEach(x => { if (o[x] === null || typeof o[x] !== 'object') o[x] = {}; o = o[x]; });
      if (v === undefined || v === '__delete__') delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = v;
    });
    this.docs.set(p, next); this.rev++; this._save(); return { id: p.split('/').pop() };
  }
  add(col, data) { const id = crypto.randomBytes(10).toString('base64url'); this.set(Store.clean(col) + '/' + id, data); return { id }; }
  delete(p) { p = Store.clean(p); this.docs.delete(p); this.rev++; this._save(); return {}; }
  /* all documents directly inside a collection, then filter / sort / limit */
  query(col, q) {
    col = Store.clean(col); q = q || {}; const pre = col + '/'; let rows = [];
    for (const [k, v] of this.docs) if (k.startsWith(pre) && !k.slice(pre.length).includes('/')) rows.push({ id: k.slice(pre.length), data: JSON.parse(JSON.stringify(v)) });
    const field = (o, f) => String(f).split('.').reduce((a, x) => (a == null ? undefined : a[x]), o);
    (q.where || []).forEach(([f, op, val]) => {
      rows = rows.filter(r => {
        const x = field(r.data, f);
        switch (op) {
          case '==': case '===': return JSON.stringify(x) === JSON.stringify(val);
          case '!=': return JSON.stringify(x) !== JSON.stringify(val);
          case '<': return x < val; case '<=': return x <= val; case '>': return x > val; case '>=': return x >= val;
          case 'in': return Array.isArray(val) && val.some(v => JSON.stringify(v) === JSON.stringify(x));
          case 'array-contains': return Array.isArray(x) && x.some(v => JSON.stringify(v) === JSON.stringify(val));
          default: throw Object.assign(new Error('Unsupported operator ' + op), { status: 400 });
        }
      });
    });
    (q.orderBy || []).slice().reverse().forEach(([f, dir]) => {
      rows.sort((a, b) => { const x = field(a.data, f), y = field(b.data, f); const c = x < y ? -1 : x > y ? 1 : 0; return dir === 'desc' ? -c : c; });
    });
    if (!(q.orderBy || []).length) rows.sort((a, b) => (a.id < b.id ? -1 : 1));
    if (q.limit > 0) rows = rows.slice(0, q.limit);
    return rows;
  }
}
module.exports = { Store };
