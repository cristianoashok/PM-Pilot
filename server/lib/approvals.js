'use strict';
/* One-time approval tokens.
   When the PM presses an approve, publish or push button, the app asks for a token that names the session, the kind of action and a hash of the exact payload.
   Every Jira, Confluence and email write needs a matching, unused token. A token cannot be used by another session, for another action, for a changed payload, or twice.
   One token may cover a listed batch (a sprint push): each listed item can be used once. */
const crypto = require('crypto');

const canon = v => v === null || typeof v !== 'object' ? JSON.stringify(v === undefined ? null : v) : Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
const hashOf = (tool, input) => crypto.createHash('sha256').update(String(tool) + '\n' + canon(input || {})).digest('hex');
/* Which tools change something. Everything that is not on this list is a read. */
const WRITE_TOOLS = /^(create|edit|transition|add|update|delete|send|reply|forward|label|trash|apply|remove)/i;
const isWrite = tool => WRITE_TOOLS.test(String(tool || '')) || /^(create_draft|update_draft|send_message)$/.test(String(tool || ''));

class Approvals {
  constructor(opts) { this.ttl = (opts && opts.ttlMs) || 10 * 60e3; this.max = (opts && opts.maxItems) || 300; this.t = new Map(); }
  static sid(user) { return user ? String(user.sub) + ':' + String(user.exp || '') : ''; }
  _sweep() { const now = Date.now(); for (const [k, v] of this.t) if (v.exp < now) this.t.delete(k); }
  /* items: [{ tool, hash }] */
  issue(user, items) {
    this._sweep(); if (!Array.isArray(items) || !items.length) throw Object.assign(new Error('Nothing to approve'), { status: 400 });
    if (items.length > this.max) throw Object.assign(new Error('Too many items in one approval (the limit is ' + this.max + ')'), { status: 400 });
    const left = new Map(); for (const i of items) { if (!i || !/^[A-Za-z_]{3,60}$/.test(i.tool || '') || !/^[a-f0-9]{64}$/.test(i.hash || '')) throw Object.assign(new Error('Bad approval item'), { status: 400 }); left.set(i.tool + ':' + i.hash, (left.get(i.tool + ':' + i.hash) || 0) + 1); }
    if (![...left.keys()].every(k => isWrite(k.split(':')[0]))) throw Object.assign(new Error('Only changes need an approval'), { status: 400 });
    const token = crypto.randomBytes(24).toString('base64url'); this.t.set(token, { sid: Approvals.sid(user), left, exp: Date.now() + this.ttl }); return { token, expiresIn: Math.round(this.ttl / 1000), items: items.length };
  }
  /* true once; false for a missing, expired, foreign, wrong-action or already-used token */
  consume(user, token, tool, hash) {
    this._sweep(); const t = this.t.get(String(token || '')); if (!t) return false; if (t.sid !== Approvals.sid(user)) return false;
    const k = tool + ':' + hash, n = t.left.get(k); if (!n) return false; if (n === 1) t.left.delete(k); else t.left.set(k, n - 1); if (!t.left.size) this.t.delete(token); return true;
  }
}
module.exports = { Approvals, hashOf, isWrite, canon };
