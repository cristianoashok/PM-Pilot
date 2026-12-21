'use strict';
/* The Rust server (server-rs) must answer like the Node server (server/). Each check below runs the same requests
   against both, each with its own empty data folder, and compares status, body and the headers that matter.
   Covered so far (Tauri plan stages 2 and 3): pages and headers, first-account setup, sign in and out, wrong
   passwords and the 15-minute pause, People (add, role, password, remove, keep one Admin), the app page and its
   Content Security Policy, files, and that accounts and sessions made by one server work on the other.
   Skipped when the Rust server has not been built (cargo build --release in server-rs). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const RUST = path.join(ROOT, 'server-rs', 'target', 'release', process.platform === 'win32' ? 'pm-pilot-server.exe' : 'pm-pilot-server');
const have = fs.existsSync(RUST);

function start(kind, dataDir, extra) {
  const env = Object.assign({}, process.env, { PMP_DATA_DIR: dataDir, PMP_NO_SEED: '1', PMP_ROOT: ROOT }, extra || {});
  const p = kind === 'node' ? spawn(process.execPath, [path.join(ROOT, 'server', 'desktop.js')], { env, cwd: ROOT }) : spawn(RUST, ['--desktop'], { env, cwd: ROOT });
  return new Promise((ok, no) => {
    let buf = ''; p.stdout.on('data', d => { buf += d; const m = buf.match(/PMP_URL (\S+)/); if (m) ok({ url: m[1], stop: () => new Promise(r => { p.on('exit', r); p.stdin.end(); }) }); });
    p.on('error', no); setTimeout(() => no(new Error(kind + ' did not start')), 15000);
  });
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-parity-'));

/* one request; returns what we compare */
async function call(s, p, opts) {
  opts = opts || {};
  const h = Object.assign({}, opts.headers || {}); if (opts.cookie) h.cookie = opts.cookie; if (opts.body !== undefined) { h['content-type'] = 'application/json'; if (!h.origin) h.origin = s.url; }
  const r = await fetch(s.url + p, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers: h, body: opts.body === undefined ? undefined : (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)), redirect: 'manual' });
  const text = await r.text();
  const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  const sess = (cookies.find(c => c.startsWith('pmp_session=')) || '').split(';')[0];
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch (e) { return null; } })(), cookies, cookie: sess && sess !== 'pmp_session=' ? sess : '',
    head: ['content-type', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'cache-control', 'content-security-policy', 'location'].reduce((o, k) => { o[k] = r.headers.get(k); return o; }, {}) };
}
/* what must be equal: status, headers, body (JSON with dates removed), and the cookie's attributes (not its signed value) */
function shape(r) {
  const strip = v => JSON.parse(JSON.stringify(v, (k, x) => (k === 'created' ? '<date>' : x)));
  return { status: r.status, head: r.head, body: r.json !== null ? strip(r.json) : r.text.replace(/127\.0\.0\.1:\d+/g, 'HOST'), cookies: r.cookies.map(c => c.replace(/=[^;]+;/, '=<v>;')) };
}

async function both(fn) {
  const a = await start('node', tmp()), b = await start('rust', tmp());
  try { return { node: await fn(a), rust: await fn(b) }; } finally { await a.stop(); await b.stop(); }
}

test('Rust server answers like the Node server: setup, sign in, People, pages, files', { skip: !have && 'build server-rs first (cargo build --release)' }, async () => {
  const r = await both(async s => {
    const out = [];
    const q = async (name, p, o) => { const x = await call(s, p, o); out.push([name, shape(x)]); return x; };
    await q('first visit shows setup', '/');
    await q('api before sign-in', '/api/users');
    await q('healthz', '/healthz');
    await q('setup needs a valid name', '/auth/setup', { body: { name: 'Ann', email: 'a b', password: 'correct horse battery' } });
    await q('setup needs a long password', '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'short' } });
    await q('setup from another site is refused', '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' }, headers: { origin: 'https://evil.example' } });
    await q('bad JSON', '/auth/setup', { body: '{not json' });
    const setup = await q('setup', '/auth/setup', { body: { name: 'Ann', email: ' Ann@X.org ', password: 'correct horse battery' } });
    await q('setup only once', '/auth/setup', { body: { name: 'Bob', email: 'bob@x.org', password: 'correct horse battery' } });
    const ck = setup.cookie;
    await q('app page with door', '/', { cookie: ck });
    await q('index.html too', '/index.html', { cookie: ck });
    await q('a file', '/manifest.webmanifest', { cookie: ck });
    await q('a missing file', '/nope.js', { cookie: ck });
    await q('no climbing out', '/../package.json', { cookie: ck });
    await q('People page', '/users', { cookie: ck });
    await q('Audit page', '/audit', { cookie: ck });
    await q('people list', '/api/users', { cookie: ck });
    await q('add a PM', '/api/users', { cookie: ck, body: { action: 'add', name: 'Pat', email: 'pat@x.org', password: 'correct horse battery', role: 'pm' } });
    await q('add the same again', '/api/users', { cookie: ck, body: { action: 'add', name: 'Pat', email: 'pat@x.org', password: 'correct horse battery', role: 'pm' } });
    await q('add with a bad role', '/api/users', { cookie: ck, body: { action: 'add', name: 'Q', email: 'q@x.org', password: 'correct horse battery', role: 'boss' } });
    await q('add management', '/api/users', { cookie: ck, body: { action: 'add', email: 'mo@x.org', password: 'correct horse battery', role: 'management' } });
    await q('add no-access', '/api/users', { cookie: ck, body: { action: 'add', name: 'Nia', email: 'nia', password: 'correct horse battery', role: 'none' } });
    await q('last Admin cannot step down', '/api/users', { cookie: ck, body: { action: 'role', email: 'ann@x.org', role: 'pm' } });
    await q('last Admin cannot be removed', '/api/users', { cookie: ck, body: { action: 'remove', email: 'ann@x.org' } });
    await q('unknown action', '/api/users', { cookie: ck, body: { action: 'fly' } });
    await q('change a password', '/api/users', { cookie: ck, body: { action: 'password', email: 'pat@x.org', password: 'another long password' } });
    await q('password too short', '/api/users', { cookie: ck, body: { action: 'password', email: 'pat@x.org', password: 'x' } });
    await q('old password fails', '/auth/login', { body: { email: 'pat@x.org', password: 'correct horse battery' } });
    const pat = await q('new password works', '/auth/login', { body: { email: 'PAT@x.org', password: 'another long password' } });
    await q('a PM cannot see People', '/api/users', { cookie: pat.cookie });
    await q('a PM gets no People page (app 404 for files)', '/users', { cookie: pat.cookie });
    await q('no-access account is refused', '/auth/login', { body: { email: 'nia', password: 'correct horse battery' } });
    const mo = await q('management signs in', '/auth/login', { body: { email: 'mo@x.org', password: 'correct horse battery' } });
    await q('management may read the app', '/', { cookie: mo.cookie });
    await q('promote to none', '/api/users', { cookie: ck, body: { action: 'role', email: 'mo@x.org', role: 'none' } });
    await q('now no access page', '/', { cookie: mo.cookie });
    await q('now no API', '/api/users', { cookie: mo.cookie });
    await q('remove Pat', '/api/users', { cookie: ck, body: { action: 'remove', email: 'pat@x.org' } });
    await q('removed person is signed out', '/api/users', { cookie: pat.cookie });
    for (let i = 0; i < 9; i++) await q('wrong password ' + (i + 1), '/auth/login', { body: { email: 'ann@x.org', password: 'nope nope nope' } });
    await q('right password after 8 tries is still paused', '/auth/login', { body: { email: 'ann@x.org', password: 'correct horse battery' } });
    await q('a forged cookie', '/', { cookie: 'pmp_session=eyJzdWIiOiJhbm5AeC5vcmcifQ.AAAA' });
    await q('sign out', '/auth/logout', { cookie: ck });
    return out;
  });
  assert.strictEqual(r.rust.length, r.node.length);
  r.node.forEach(([name, n], i) => { const [, x] = r.rust[i]; assert.deepStrictEqual(x, n, 'differs at: ' + name); });
});

test('accounts, sessions and the audit log made by one server work on the other', { skip: !have && 'build server-rs first' }, async () => {
  const dir = tmp();
  const a = await start('node', dir);
  const setup = await call(a, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } });
  await call(a, '/api/users', { cookie: setup.cookie, body: { action: 'add', name: 'Pat', email: 'pat@x.org', password: 'correct horse battery', role: 'pm' } });
  await a.stop();
  const b = await start('rust', dir);
  try {
    assert.strictEqual((await call(b, '/api/users', { cookie: setup.cookie })).status, 200, 'a Node session is valid on Rust');
    const pat = await call(b, '/auth/login', { body: { email: 'pat@x.org', password: 'correct horse battery' } });
    assert.strictEqual(pat.status, 200, 'a password hashed by Node signs in on Rust');
    await call(b, '/api/users', { cookie: setup.cookie, body: { action: 'add', name: 'Rui', email: 'rui@x.org', password: 'rust made this one', role: 'pm' } });
    await call(b, '/auth/logout', { cookie: pat.cookie });
  } finally { await b.stop(); }
  const c = await start('node', dir);
  try {
    assert.strictEqual((await call(c, '/auth/login', { body: { email: 'rui@x.org', password: 'rust made this one' } })).status, 200, 'a password hashed by Rust signs in on Node');
    const audit = await call(c, '/api/audit', { cookie: setup.cookie });
    assert.strictEqual(audit.json.integrity.ok, true, 'the audit chain written by both servers checks out');
    const acts = audit.json.rows.map(x => x.action).reverse();
    assert.deepStrictEqual(acts, ['auth.setup', 'user.add', 'auth.login', 'user.add', 'auth.logout', 'auth.login']);
  } finally { await c.stop(); }
});
