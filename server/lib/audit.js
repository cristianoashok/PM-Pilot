'use strict';
/* The audit log: who did what, when. Written by the server only, never by the browser.
   - audit.log lives in the data folder (mode 0600), one JSON line per event, append only.
   - The user and the time come from the session and the server clock, never from the request.
   - Each line carries a keyed hash of the line before it, so a changed, removed or reordered line is detected (verify()).
   - Only an Admin can read or export it. It holds no document text, no keys and no passwords: who, when, what kind of action, which project, which target. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Audit {
  constructor(dir, secret) {
    this.file = path.join(dir, 'audit.log'); this.secret = Buffer.concat([Buffer.from('audit:'), Buffer.from(secret)]);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(this.file)) fs.writeFileSync(this.file, '', { mode: 0o600 }); else { try { fs.chmodSync(this.file, 0o600); } catch (e) { /* not supported here */ } }
    this.seq = 0; this.prev = '0'.repeat(64);
    const last = this._lines().pop(); if (last) { try { const r = JSON.parse(last); this.seq = r.n || 0; this.prev = r.h || this.prev; } catch (e) { /* verify() will say so */ } }
  }
  _lines() { try { return fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } }
  _hash(prev, body) { return crypto.createHmac('sha256', this.secret).update(prev + body).digest('hex'); }
  /* e: { user, role, action, project, target, detail, ok, ip, kind } - strings are shortened, nothing else is stored */
  append(e) {
    const clip = (s, n) => (s == null ? '' : String(s).replace(/[\u0000-\u001f]/g, ' ').slice(0, n));
    const rec = { n: this.seq + 1, at: new Date().toISOString(), user: clip(e.user, 120), role: clip(e.role, 20), action: clip(e.action, 80), kind: clip(e.kind, 20), project: clip(e.project, 80), target: clip(e.target, 240), detail: clip(e.detail, 400), ok: e.ok === false ? false : true, ip: clip(e.ip, 60) };
    const body = JSON.stringify(rec), h = this._hash(this.prev, body); const line = JSON.stringify({ ...rec, h }) + '\n';
    fs.appendFileSync(this.file, line, { mode: 0o600 }); this.seq = rec.n; this.prev = h; return rec;
  }
  /* newest first. Filters: project, user, action (prefix), kind, since / until (ISO), q (text), limit */
  read(f) {
    f = f || {}; const out = []; const lim = Math.min(+f.limit || 200, 5000), q = String(f.q || '').toLowerCase();
    const ls = this._lines();
    for (let i = ls.length - 1; i >= 0 && out.length < lim; i--) { let r; try { r = JSON.parse(ls[i]); } catch (e) { continue; }
      if (f.project && r.project !== f.project) continue; if (f.user && r.user !== String(f.user).toLowerCase()) continue; if (f.action && !r.action.startsWith(f.action)) continue; if (f.kind && r.kind !== f.kind) continue;
      if (f.since && r.at < f.since) continue; if (f.until && r.at > f.until) continue; if (q && !(r.user + ' ' + r.action + ' ' + r.target + ' ' + r.detail + ' ' + r.project).toLowerCase().includes(q)) continue;
      delete r.h; out.push(r); }
    return out;
  }
  /* true when every line is where and what it was written as */
  verify() {
    let prev = '0'.repeat(64), n = 0, bad = null;
    this._lines().forEach((l, i) => { if (bad) return; let r; try { r = JSON.parse(l); } catch (e) { bad = i + 1; return; } const { h, ...rec } = r; if (rec.n !== n + 1 || this._hash(prev, JSON.stringify(rec)) !== h) { bad = i + 1; return; } prev = h; n = rec.n; });
    return { ok: !bad, entries: n, firstBadLine: bad };
  }
  static csv(rows) { const esc = v => { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const cols = ['n', 'at', 'user', 'role', 'action', 'kind', 'project', 'target', 'detail', 'ok', 'ip']; return [cols.join(',')].concat(rows.map(r => cols.map(c => esc(r[c])).join(','))).join('\r\n') + '\r\n'; }
}
module.exports = { Audit };
