'use strict';
/* Runs the PM Pilot server (server-rs, built with cargo build --release) for the tests, with the same small interface
   the tests used with the earlier Node server: createServer(configFromEnv({}, {...})).server.listen(0, host, cb).
   The server is its own program, so what the tests read directly (documents, members, the audit log) is read from the
   data folder: pmpilot.db (SQLite, through node:sqlite), users.json, secret.key and audit.log.
   Session cookies the tests make themselves use the server's documented format: base64url(JSON).HMAC-SHA256. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const BIN = path.join(ROOT, 'server-rs', 'target', 'release', process.platform === 'win32' ? 'pm-pilot-server.exe' : 'pm-pilot-server');
if (!fs.existsSync(BIN)) throw new Error('Build the server first: cargo build --release --manifest-path server-rs/Cargo.toml');

/* the settings, with the same names and defaults as the server's environment settings */
function configFromEnv(env, over) {
  const o = over || {};
  return Object.assign({ mode: 'local', host: '127.0.0.1', port: 3000, baseUrl: '', dataDir: path.join(process.cwd(), 'data'), sessionHours: 336, sessionSecret: '', oidcSessionMinutes: 60,
    connectSrc: '', anthropicKey: '', anthropicBase: '', jira: { site: '', email: '', token: '' }, asana: { token: '', base: '' }, oidc: {}, seedDemo: false }, o);
}

const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const list = v => Array.isArray(v) ? v.join(',') : (v || '');

function envOf(cfg, port) {
  const o = cfg.oidc || {};
  const e = { PORT: String(port), HOST: '127.0.0.1', BASE_URL: 'http://127.0.0.1:' + port, DATA_DIR: cfg.dataDir, PMP_ROOT: ROOT, AUTH_MODE: cfg.mode,
    SESSION_SECRET: cfg.sessionSecret || '', SESSION_HOURS: String(cfg.sessionHours), OIDC_SESSION_MINUTES: String(cfg.oidcSessionMinutes), PMP_CONNECT_SRC: cfg.connectSrc || '',
    ANTHROPIC_API_KEY: cfg.anthropicKey || '', ANTHROPIC_BASE_URL: cfg.anthropicBase || '',
    JIRA_SITE: (cfg.jira || {}).site || '', JIRA_EMAIL: (cfg.jira || {}).email || '', JIRA_API_TOKEN: (cfg.jira || {}).token || '', ASANA_TOKEN: (cfg.asana || {}).token || '', ASANA_BASE: (cfg.asana || {}).base || '',
    OIDC_ISSUER: o.issuer || '', OIDC_CLIENT_ID: o.clientId || '', OIDC_CLIENT_SECRET: o.clientSecret || '', OIDC_SCOPE: o.scope || '', OIDC_ROLE_CLAIM: o.roleClaim || '',
    OIDC_REQUIRE_EMAIL_VERIFIED: o.requireEmailVerified === false ? '0' : '1', OIDC_ADMIN_VALUES: list(o.adminValues), OIDC_PM_VALUES: list(o.pmValues), OIDC_MANAGEMENT_VALUES: list(o.managementValues),
    PMP_NO_SEED: cfg.seedDemo ? '0' : '1', NO_PROXY: '127.0.0.1,localhost' };
  const keep = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PORT|HOST|BASE_URL|DATA_DIR|AUTH_MODE|SESSION_|OIDC_|ANTHROPIC_|JIRA_|ASANA_|PMP_)/.test(k)));
  return Object.assign(keep, e);
}

function openDb(dir) {
  const file = path.join(dir, 'pmpilot.db'); if (!fs.existsSync(file)) return null;
  const { DatabaseSync } = require('node:sqlite'); return new DatabaseSync(file, { readOnly: true });
}
const withDb = (dir, f, none) => { const db = openDb(dir); if (!db) return none; try { return f(db); } finally { db.close(); } };

function createServer(cfg) {
  let child = null, port = 0;
  const secret = () => cfg.sessionSecret ? Buffer.from(cfg.sessionSecret) : fs.readFileSync(path.join(cfg.dataDir, 'secret.key'));
  const auth = {
    cfg,
    /* a session (or, with __s, a sign-in state) cookie value, as the server signs them */
    sign(payload, hours) {
      const h = hours || (cfg.mode === 'oidc' ? cfg.oidcSessionMinutes / 60 : cfg.sessionHours);
      const body = Buffer.from(JSON.stringify(Object.assign({}, payload, { exp: Date.now() + h * 3600e3 }))).toString('base64url');
      return body + '.' + crypto.createHmac('sha256', secret()).update(body).digest('base64url');
    },
    signed(payload, minutes) { return this.sign(Object.assign({}, payload, { __s: 1 }), (minutes || 10) / 60); }
  };
  const store = {
    get(p) { return withDb(cfg.dataDir, db => { const r = db.prepare('SELECT data FROM docs WHERE path=?').get(p); return r ? { exists: true, data: JSON.parse(r.data) } : { exists: false, data: null }; }, { exists: false, data: null }); },
    hasPrefix(pre) { return withDb(cfg.dataDir, db => db.prepare('SELECT COUNT(*) AS n FROM docs WHERE substr(path,1,?)=?').get((pre + '/').length, pre + '/').n > 0, false); },
    flush() { /* every write is already in the database */ }
  };
  const accessData = () => withDb(cfg.dataDir, db => { const r = db.prepare("SELECT v FROM meta WHERE k='access'").get(); return r ? JSON.parse(r.v) : { projects: {} }; }, { projects: {} });
  const access = {
    has(pid) { return !!(accessData().projects || {})[pid]; },
    memberRole(user, pid) { const p = (accessData().projects || {})[pid]; if (!p) return null; const s = String(user.sub || '').toLowerCase();
      return (p.owners || []).includes(s) ? 'owner' : (p.pms || []).includes(s) ? 'pm' : (p.viewers || []).includes(s) ? 'viewer' : null; }
  };
  const lines = () => { try { return fs.readFileSync(path.join(cfg.dataDir, 'audit.log'), 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const audit = {
    /* newest first, with the same filters as GET /api/audit */
    read(f) {
      f = f || {}; const out = [], lim = Math.min(+f.limit || 200, 5000), q = String(f.q || '').toLowerCase(), ls = lines();
      for (let i = ls.length - 1; i >= 0 && out.length < lim; i--) { let r; try { r = JSON.parse(ls[i]); } catch (e) { continue; }
        if (f.project && r.project !== f.project) continue; if (f.user && r.user !== String(f.user).toLowerCase()) continue; if (f.action && !r.action.startsWith(f.action)) continue; if (f.kind && r.kind !== f.kind) continue;
        if (q && !(r.user + ' ' + r.action + ' ' + r.target + ' ' + r.detail + ' ' + r.project).toLowerCase().includes(q)) continue; delete r.h; out.push(r); }
      return out;
    },
    /* checks the chain of keyed hashes, line by line */
    verify() {
      const key = Buffer.concat([Buffer.from('audit:'), secret()]); let prev = '0'.repeat(64), n = 0, bad = null;
      lines().forEach((l, i) => { if (bad) return; let r; try { r = JSON.parse(l); } catch (e) { bad = i + 1; return; } const { h, ...rec } = r;
        if (rec.n !== n + 1 || crypto.createHmac('sha256', key).update(prev + JSON.stringify(rec)).digest('hex') !== h) { bad = i + 1; return; } prev = h; n = rec.n; });
      return { ok: !bad, entries: n, firstBadLine: bad };
    }
  };
  const server = {
    listen(p, host, cb) {
      (async () => {
        port = p || await freePort(); cfg.baseUrl = 'http://127.0.0.1:' + port;
        const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-cwd-'));
        child = spawn(BIN, [], { env: envOf(cfg, port), cwd, stdio: ['ignore', 'ignore', 'pipe'] });
        let err = ''; child.stderr.on('data', d => { err += d; });
        for (let i = 0; i < 200; i++) {
          if (child.exitCode !== null) throw new Error('the server stopped: ' + err);
          try { if ((await fetch(cfg.baseUrl + '/healthz')).ok) return; } catch (e) { /* not yet */ }
          await new Promise(r => setTimeout(r, 50));
        }
        throw new Error('the server did not start: ' + err);
      })().then(() => cb && cb(), e => { server.error = e; if (cb) cb(e); });
      return server;
    },
    address() { return { port, address: '127.0.0.1', family: 'IPv4' }; },
    close(cb) {
      if (!child || child.exitCode !== null) { if (cb) setImmediate(cb); return server; }
      child.once('exit', () => cb && cb()); child.kill('SIGTERM'); return server;
    },
    listenerCount() { return 1; }
  };
  return { server, cfg, auth, store, access, audit };
}

/* the hash an approval names: the tool and its exact input, with object keys sorted */
const canon = v => v === null || typeof v !== 'object' ? JSON.stringify(v === undefined ? null : v) : Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
const hashOf = (tool, input) => crypto.createHash('sha256').update(String(tool) + '\n' + canon(input || {})).digest('hex');

module.exports = { createServer, configFromEnv, hashOf, ROOT, BIN };
