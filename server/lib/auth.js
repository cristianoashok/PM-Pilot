'use strict';
/* Sign-in and roles.
   Roles:  admin       manages users, Company setup, AI company setup and who is on which project
           pm          reads and writes the projects they are a member of
           management  reads every project, never writes
           anyone else  no access
   Project access is checked in lib/access.js on every /api/db call.
   Modes:  local  - accounts kept in the data folder (first visit creates the first PM)
           oidc   - sign in through your company identity provider (Entra ID, Okta, Google Workspace, Keycloak ...) */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const b64 = b => Buffer.from(b).toString('base64url');
const ROLES = ['admin', 'pm', 'management', 'none'];
const hash = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('base64url');

class Auth {
  constructor(cfg) {
    this.cfg = cfg; this.file = path.join(cfg.dataDir, 'users.json'); this.secretFile = path.join(cfg.dataDir, 'secret.key');
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    this.users = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {};
    if (cfg.sessionSecret) this.secret = Buffer.from(cfg.sessionSecret);
    else if (fs.existsSync(this.secretFile)) this.secret = fs.readFileSync(this.secretFile);
    else { this.secret = crypto.randomBytes(32); fs.writeFileSync(this.secretFile, this.secret, { mode: 0o600 }); }
    this.tries = new Map();
    /* older installs had only pm / management: the first PM becomes the Admin */
    if (cfg.mode === 'local') { const us = Object.entries(this.users); if (us.length && !us.some(([, u]) => u.role === 'admin')) { const first = us.filter(([, u]) => u.role === 'pm').sort((a, b) => String(a[1].created).localeCompare(String(b[1].created)))[0]; if (first) { first[1].role = 'admin'; this._save(); } } }
  }
  /* a short-lived signed value (used for the sign-in state, so nothing waits in server memory) */
  signed(payload, minutes) { return this.sign({ ...payload, __s: 1 }, (minutes || 10) / 60); }
  unsigned(tok) { const p = this._verifyRaw(tok); return p && p.__s ? p : null; }
  _save() { fs.writeFileSync(this.file, JSON.stringify(this.users, null, 1), { mode: 0o600 }); }
  needsSetup() { return this.cfg.mode === 'local' && Object.keys(this.users).length === 0; }
  /* ---- sessions: a signed token in a cookie ---- */
  sign(payload, hours) {
    const body = b64(JSON.stringify({ ...payload, exp: Date.now() + (hours || (this.cfg.mode === 'oidc' ? this.cfg.oidcSessionMinutes / 60 : this.cfg.sessionHours)) * 3600e3 }));
    return body + '.' + crypto.createHmac('sha256', this.secret).update(body).digest('base64url');
  }
  verify(tok) { const p = this._verifyRaw(tok); if (!p || p.__s) return null;
    if (this.cfg.mode === 'local') { const u = this.users[p.sub]; if (!u || u.disabled) return null; p.role = u.role; p.name = u.name; }
    return p; }
  _verifyRaw(tok) {
    const [body, sig] = String(tok || '').split('.'); if (!body || !sig) return null;
    const want = crypto.createHmac('sha256', this.secret).update(body).digest();
    let got; try { got = Buffer.from(sig, 'base64url'); } catch (e) { return null; }
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch (e) { return null; }
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  }
  userFromReq(req) {
    const c = this.cookieValue(req, 'pmp_session'); return c ? this.verify(c) : null;
  }
  cookie(tok, clear, name, seconds) { name = name || 'pmp_session'; return `${name}=${clear ? '' : tok}; Path=/; HttpOnly; SameSite=Lax;${this.cfg.secure ? ' Secure;' : ''} Max-Age=${clear ? 0 : (seconds || this.sessionSeconds())}`; }
  sessionSeconds() { return Math.round((this.cfg.mode === 'oidc' ? this.cfg.oidcSessionMinutes / 60 : this.cfg.sessionHours) * 3600); }
  cookieValue(req, name) { const c = String(req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(name + '=')); return c ? c.slice(name.length + 1) : ''; }
  canRead(u) { return !!u && (u.role === 'admin' || u.role === 'pm' || u.role === 'management'); }
  canWrite(u) { return !!u && (u.role === 'admin' || u.role === 'pm'); }
  isAdmin(u) { return !!u && u.role === 'admin'; }
  /* ---- local accounts ---- */
  _throttle(key) { const t = this.tries.get(key) || { n: 0, at: Date.now() }; if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); } if (t.n >= 8) throw Object.assign(new Error('Too many attempts. Wait 15 minutes.'), { status: 429 }); t.n++; this.tries.set(key, t); }
  addUser(email, name, password, role) {
    email = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email) && !/^[a-z0-9._-]{3,}$/.test(email)) throw Object.assign(new Error('Enter an email or a username'), { status: 400 });
    if (String(password || '').length < 10) throw Object.assign(new Error('Use a password of at least 10 characters'), { status: 400 });
    if (!ROLES.includes(role)) throw Object.assign(new Error('Role must be admin, pm, management or none'), { status: 400 });
    if (this.users[email]) throw Object.assign(new Error('That user already exists'), { status: 409 });
    const salt = crypto.randomBytes(16).toString('base64url');
    this.users[email] = { name: name || email, role, salt, hash: hash(password, salt), created: new Date().toISOString() }; this._save(); return email;
  }
  login(email, password) {
    email = String(email || '').trim().toLowerCase(); this._throttle(email);
    const u = this.users[email]; const salt = u ? u.salt : 'x'.repeat(22); const h = hash(password, salt);
    if (!u || u.disabled || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u.hash))) throw Object.assign(new Error('Wrong email or password'), { status: 401 });
    this.tries.delete(email); return { sub: email, name: u.name, role: u.role };
  }
  setRole(email, role) { if (!this.users[email]) throw Object.assign(new Error('No such user'), { status: 404 }); if (!ROLES.includes(role)) throw Object.assign(new Error('Bad role'), { status: 400 });
    if (this.users[email].role === 'admin' && role !== 'admin' && Object.values(this.users).filter(x => x.role === 'admin' && !x.disabled).length < 2) throw Object.assign(new Error('Keep at least one Admin'), { status: 400 });
    this.users[email].role = role; this._save(); }
  setPassword(email, pw) { if (String(pw || '').length < 10) throw Object.assign(new Error('Use a password of at least 10 characters'), { status: 400 }); const u = this.users[email]; if (!u) throw Object.assign(new Error('No such user'), { status: 404 }); u.salt = crypto.randomBytes(16).toString('base64url'); u.hash = hash(pw, u.salt); this._save(); }
  removeUser(email) { const u = this.users[email]; if (!u) return; if (u.role === 'admin' && Object.values(this.users).filter(x => x.role === 'admin' && !x.disabled).length < 2) throw Object.assign(new Error('Keep at least one Admin'), { status: 400 }); delete this.users[email]; this._save(); }
  list() { return Object.entries(this.users).map(([email, u]) => ({ email, name: u.name, role: u.role, created: u.created })); }
}

/* ---- OpenID Connect (authorization code + PKCE + nonce) ----
   The pending sign-in (state, nonce, PKCE verifier) lives in a signed cookie that lasts 10 minutes, not in server memory.
   The session lasts OIDC_SESSION_MINUTES (default 60); after that the browser is sent back to the identity provider,
   which signs a person in again silently (prompt=none) when they still have a session there. */
class Oidc {
  constructor(cfg, auth, jose) { this.cfg = cfg; this.auth = auth; this.jose = jose; this.meta = null; this.jwks = null; }
  async discover() {
    if (this.meta) return this.meta;
    const r = await fetch(this.cfg.oidc.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration'); if (!r.ok) throw new Error('OIDC discovery failed: ' + r.status);
    this.meta = await r.json(); this.jwks = this.jose.createRemoteJWKSet(new URL(this.meta.jwks_uri)); return this.meta;
  }
  /* returns { url, pending } - the caller sets the pending value as a signed cookie */
  async loginUrl(silent) {
    const m = await this.discover(), state = crypto.randomBytes(16).toString('base64url'), nonce = crypto.randomBytes(16).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const u = new URL(m.authorization_endpoint);
    const q = { response_type: 'code', client_id: this.cfg.oidc.clientId, redirect_uri: this.cfg.baseUrl + '/auth/callback', scope: this.cfg.oidc.scope, state, nonce, code_challenge: challenge, code_challenge_method: 'S256' };
    if (silent) q.prompt = 'none';
    Object.entries(q).forEach(([k, v]) => u.searchParams.set(k, v));
    return { url: u.toString(), pending: this.auth.signed({ state, nonce, verifier, silent: !!silent }, 10) };
  }
  rolesFrom(claims) {
    const c = this.cfg.oidc; const raw = claims[c.roleClaim]; const vals = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(x => String(x).toLowerCase());
    const has = list => (list || []).some(x => vals.includes(String(x).toLowerCase()));
    if (has(c.adminValues)) return 'admin'; if (has(c.pmValues)) return 'pm'; if (has(c.managementValues)) return 'management'; return 'none';
  }
  /* pendingCookie: the value of the pmp_oidc cookie. Throws with status 400/401 on anything wrong. */
  async callback(code, state, pendingCookie) {
    const p = this.auth.unsigned(pendingCookie); if (!p || !p.state || p.state !== state) throw Object.assign(new Error('Sign-in expired or did not start here. Try again.'), { status: 400 });
    const m = await this.discover();
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.cfg.baseUrl + '/auth/callback', client_id: this.cfg.oidc.clientId, code_verifier: p.verifier });
    if (this.cfg.oidc.clientSecret) body.set('client_secret', this.cfg.oidc.clientSecret);
    const r = await fetch(m.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }); const t = await r.json();
    if (!r.ok || !t.id_token) throw Object.assign(new Error('The identity provider refused the sign-in'), { status: 401 });
    let payload; try { ({ payload } = await this.jose.jwtVerify(t.id_token, this.jwks, { issuer: m.issuer, audience: this.cfg.oidc.clientId })); } catch (e) { throw Object.assign(new Error('The sign-in token could not be verified'), { status: 401 }); }
    if (!payload.nonce || payload.nonce !== p.nonce) throw Object.assign(new Error('The sign-in token does not belong to this sign-in (nonce)'), { status: 401 });
    const email = String(payload.email || '').trim();
    if (!email) throw Object.assign(new Error('The identity provider did not return an email address'), { status: 401 });
    if (this.cfg.oidc.requireEmailVerified !== false && payload.email_verified !== true && payload.email_verified !== 'true') throw Object.assign(new Error('Your email address is not verified at the identity provider'), { status: 403, code: 'email_unverified' });
    return { sub: email.toLowerCase(), name: payload.name || email, role: this.rolesFrom(payload) };
  }
}
module.exports = { Auth, Oidc, ROLES };
