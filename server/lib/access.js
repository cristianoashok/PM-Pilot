'use strict';
/* Who can open which project, checked by the server on every /api/db call.
   A project has members: owners (PMs who run it and can change who is on it), other PMs, and Management viewers.
   Management sees every project but never writes. An Admin manages membership and company settings and does not need
   (and does not automatically get) project content. Membership lives in access.json, outside the document store,
   so no /api/db call can read or change it. */
const fs = require('fs');
const path = require('path');

const COMPANY_ONLY = new Set(['workspace/ai', 'workspace/agent_cfg', 'workspace/agent_prompts', 'workspace/company']); /* only an Admin writes these */
const uniq = a => [...new Set((a || []).map(x => String(x).trim().toLowerCase()).filter(Boolean))];

class Access {
  constructor(dir, auth) {
    this.file = path.join(dir, 'access.json'); this.auth = auth;
    this.d = { projects: {} };
    if (fs.existsSync(this.file)) { try { this.d = JSON.parse(fs.readFileSync(this.file, 'utf8')); this.d.projects = this.d.projects || {}; } catch (e) { throw new Error('Could not read ' + this.file + ': ' + e.message); } }
  }
  _save() { fs.mkdirSync(path.dirname(this.file), { recursive: true }); const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.d, null, 1), { mode: 0o600 }); fs.renameSync(t, this.file); try { fs.chmodSync(this.file, 0o600); } catch (e) { /* not supported here */ } }
  has(pid) { return !!this.d.projects[pid]; }
  get(pid) { const p = this.d.projects[pid]; return p ? { owners: p.owners.slice(), pms: p.pms.slice(), viewers: p.viewers.slice(), created_by: p.created_by, created: p.created } : null; }
  ids() { return Object.keys(this.d.projects); }
  register(pid, creator) { if (this.d.projects[pid]) return false; this.d.projects[pid] = { owners: [String(creator).toLowerCase()], pms: [], viewers: [], created_by: String(creator).toLowerCase(), created: new Date().toISOString() }; this._save(); return true; }
  remove(pid) { if (this.d.projects[pid]) { delete this.d.projects[pid]; this._save(); } }
  /* members = { owners:[email], pms:[email], viewers:[email] }; a project always keeps at least one owner */
  setMembers(pid, m) {
    const p = this.d.projects[pid]; if (!p) throw Object.assign(new Error('No such project'), { status: 404 });
    const owners = uniq(m.owners), pms = uniq(m.pms).filter(x => !owners.includes(x)), viewers = uniq(m.viewers).filter(x => !owners.includes(x) && !pms.includes(x));
    for (const e of [...owners, ...pms]) { const u = this.auth.users && this.auth.users[e]; if (this.auth.cfg.mode === 'local' && (!u || u.disabled)) throw Object.assign(new Error(e + ' is not a PM Pilot user'), { status: 400 }); if (this.auth.cfg.mode === 'local' && u.role !== 'pm' && u.role !== 'admin') throw Object.assign(new Error(e + ' is not a PM or Admin, so cannot be on the project team'), { status: 400 }); }
    if (!owners.length) throw Object.assign(new Error('A project needs at least one owner'), { status: 400 });
    p.owners = owners; p.pms = pms; p.viewers = viewers; this._save(); return this.get(pid);
  }
  /* what this person is on the project: 'owner' | 'pm' | 'viewer' | null */
  memberRole(user, pid) { const p = this.d.projects[pid], e = String(user && user.sub || '').toLowerCase(); if (!p || !e) return null; if (p.owners.includes(e)) return 'owner'; if (p.pms.includes(e)) return 'pm'; if (p.viewers.includes(e)) return 'viewer'; return null; }
  canRead(user, pid) { if (!user) return false; if (user.role === 'management') return this.has(pid); const m = this.memberRole(user, pid); return !!m && (user.role === 'pm' || user.role === 'admin' || m === 'viewer'); }
  canWrite(user, pid) { if (!user || (user.role !== 'pm' && user.role !== 'admin')) return false; const m = this.memberRole(user, pid); return m === 'owner' || m === 'pm'; }
  isOwner(user, pid) { return this.memberRole(user, pid) === 'owner'; }
  canManage(user, pid) { return !!user && (user.role === 'admin' || this.isOwner(user, pid)); }
  visible(user) { return this.ids().filter(id => this.canRead(user, id) || (user && user.role === 'admin')); }
  /* give existing installs an owner for every project already in the workspace list */
  adoptExisting(pids, owner) { let n = 0; pids.forEach(id => { if (!this.d.projects[id]) { this.register(id, owner); n++; } }); return n; }
}

/* What a document path is: a project's data, the project list, a company setting, an ordinary workspace document, or not allowed. */
function classify(p) {
  const s = String(p || '').split('/').filter(Boolean);
  if (!s.length) return { kind: 'deny' };
  if (s[0] === 'projects') return s.length >= 3 ? { kind: 'project', pid: s[1], sub: s[2] } : { kind: 'deny' }; /* "projects/<id>" alone and the "projects" collection are not documents the app uses */
  if (s[0] === 'workspace') { if (s.length < 2) return { kind: 'deny' }; const k = s.slice(0, 2).join('/'); if (k === 'workspace/projects') return { kind: 'list' }; if (COMPANY_ONLY.has(k)) return { kind: 'company', key: k }; return { kind: 'workspace', key: k }; }
  return { kind: 'deny' };
}

/* The decision for one /api/db call. Returns null when allowed, or { status, error }. */
function check(access, auth, user, op, p, isWrite) {
  const c = classify(p);
  if (c.kind === 'deny') return { status: 403, error: 'This path is not available' };
  if (c.kind === 'project') {
    if (!isWrite) return access.canRead(user, c.pid) ? null : { status: 403, error: 'You are not on this project', code: 'not_a_member' };
    if (c.sub === 'activity') return { status: 403, error: 'The activity log is written by the server. It cannot be changed from the browser.', code: 'blocked_by_policy' };
    if (user.role === 'management') return { status: 403, error: 'Management has view-only access', code: 'blocked_by_policy' };
    return access.canWrite(user, c.pid) ? null : { status: 403, error: 'You are not on this project', code: 'not_a_member' };
  }
  if (c.kind === 'company') { if (!isWrite) return null; return auth.isAdmin(user) ? null : { status: 403, error: 'Only an Admin can change company settings', code: 'blocked_by_policy' }; }
  if (c.kind === 'list') return null; /* filtered / merged by the route */
  if (isWrite && !auth.canWrite(user)) return { status: 403, error: 'Management has view-only access', code: 'blocked_by_policy' };
  return null;
}
module.exports = { Access, classify, check, COMPANY_ONLY };
