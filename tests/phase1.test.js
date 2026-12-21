'use strict';
/* Phase 1: supply chain and page safety. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const cp = require('child_process');
const { createServer, configFromEnv } = require('./helpers/server');

function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-'));
  const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }));
  return new Promise(ok => app.server.listen(0, '127.0.0.1', () => { const port = app.server.address().port; app.cfg.baseUrl = 'http://127.0.0.1:' + port; ok({ ...app, port, close: () => new Promise(r => app.server.close(r)) }); }));
}
const get = (s, p, cookie) => fetch('http://127.0.0.1:' + s.port + p, { redirect: 'manual', headers: cookie ? { cookie } : {} });
async function signedIn(s) { const r = await fetch('http://127.0.0.1:' + s.port + '/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json', origin: s.cfg.baseUrl }, body: JSON.stringify({ name: 'Pat', email: 'pat@x.org', password: 'correct horse battery' }) }); return (r.headers.get('set-cookie') || '').split(';')[0]; }

test('the app page carries a CSP: no eval, no plugins, no framing, own scripts only', async () => {
  const s = await boot(); try {
    const c = await signedIn(s); const r = await get(s, '/', c); const csp = r.headers.get('content-security-policy'); assert.ok(csp, 'CSP header present');
    assert.match(csp, /default-src 'self'/); assert.match(csp, /object-src 'none'/); assert.match(csp, /frame-ancestors 'none'/);
    assert.ok(!/'unsafe-eval'/.test(csp), 'no unsafe-eval'); assert.ok(!/script-src[^;]*unsafe-inline/.test(csp), 'no inline scripts without a hash');
    assert.match(csp, /connect-src 'self'[^;]*api\.anthropic\.com/);
    for (const bad of ['*.cloudflare', 'cdn.jsdelivr', 'unpkg', 'cdnjs']) assert.ok(!csp.includes(bad), bad + ' is not allowed');
    const login = await get(s, '/'); assert.ok(login.headers.get('content-security-policy'), 'sign-in and setup pages carry it too');
  } finally { await s.close(); } });

test('vendor files are served with the right type so the PDF reader loads', async () => {
  const s = await boot(); try {
    const c = await signedIn(s);
    for (const [f, t] of [['pdf.min.mjs', 'text/javascript'], ['jspdf.umd.min.js', 'text/javascript'], ['purify.min.js', 'text/javascript']]) { const r = await get(s, '/vendor/' + f, c); assert.strictEqual(r.status, 200, f); assert.match(r.headers.get('content-type'), new RegExp(t)); }
  } finally { await s.close(); } });

test('the built app never loads code, fonts or styles from another website', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const bad = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["'](https?:)?\/\/[^"']+/gi)].map(m => m[0].slice(0, 100)); assert.deepStrictEqual(bad, [], 'external script/link tags');
  assert.ok(!/@import\s+url\(["']?https?:/i.test(html), 'no CSS @import from a website');
  assert.ok(!/fonts\.googleapis|fonts\.gstatic|cdnjs\.cloudflare|cdn\.jsdelivr|unpkg\.com/.test(html), 'no CDN address outside the vendor table');
  assert.match(html, /<meta http-equiv="Content-Security-Policy"/); assert.match(html, /const PMP_DEMO=false/);
  const code = html.replace(/<style[\s\S]*?<\/style>/g, ''); assert.ok(!/(^|[^\w$.])eval\s*\(/.test(code), 'the app code does not call eval()'); assert.ok(!/new Function\s*\(/.test(code), 'no new Function()');
});

test('vendor manifest: one version of each library, with hashes that match the files', () => {
  const dir = path.join(__dirname, '..', 'app', 'vendor'), m = JSON.parse(fs.readFileSync(path.join(dir, 'MANIFEST.json'), 'utf8')).files;
  const crypto = require('crypto');
  for (const [f, v] of Object.entries(m)) assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex'), v.sha256, f);
  assert.strictEqual(Object.keys(m).filter(f => /mammoth/.test(f)).length, 1, 'one mammoth'); assert.ok(!Object.keys(m).some(f => /^xlsx/.test(f)), 'no xlsx (SheetJS 0.18.5 has advisories; ExcelJS is used)');
});

test('the raw-HTML check passes (no new unreviewed innerHTML / insertAdjacentHTML / outerHTML)', { skip: !fs.existsSync(process.env.PMP_SRC || '/home/claude/v2/tools/check_html_sinks.js') }, () => {
  const src = process.env.PMP_SRC || '/home/claude/v2/tools'; const r = cp.spawnSync('node', [path.join(src, 'check_html_sinks.js')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('a Windows checkout keeps the app files byte for byte, so their script hashes still match', () => {
  const ga = fs.readFileSync(path.join(__dirname, '..', '.gitattributes'), 'utf8');
  for (const d of ['app/**', 'shim/**', 'server-rs/pages/**']) assert.match(ga, new RegExp('^' + d.replace(/[*]/g, '\\*') + ' -text$', 'm'), d + ' is not converted');
  assert.ok(ga.indexOf('* text=auto') < ga.indexOf('app/** -text'), 'the general rule comes first, so the app rule wins');
  const r = cp.spawnSync('git', ['check-attr', 'text', 'app/index.html', 'app/login.html', 'shim/door.js'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  if (r.status === 0) for (const l of r.stdout.trim().split('\n')) assert.match(l, /: text: unset$/, l);
});
