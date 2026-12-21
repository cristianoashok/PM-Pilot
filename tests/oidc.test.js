'use strict';
/* Company sign-in (OpenID Connect) against a mock identity provider. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { createServer, configFromEnv } = require('./helpers/server');

async function mockIdp() {
  const jose = require('jose'); const { publicKey, privateKey } = await jose.generateKeyPair('RS256'); const jwk = await jose.exportJWK(publicKey); jwk.kid = 'k1'; jwk.alg = 'RS256';
  const idp = { next: null, issuer: '', jose };
  idp.token = claims => new jose.SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(idp.issuer).setAudience('cid').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  idp.server = http.createServer(async (q, r) => { const send = o => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
    if (q.url.startsWith('/.well-known')) return send({ issuer: idp.issuer, authorization_endpoint: idp.issuer + '/authorize', token_endpoint: idp.issuer + '/token', jwks_uri: idp.issuer + '/jwks' });
    if (q.url === '/jwks') return send({ keys: [jwk] });
    if (q.url === '/token') { let b = ''; q.on('data', d => b += d); return q.on('end', async () => send({ id_token: await idp.token(idp.next) })); }
    r.statusCode = 404; r.end(); });
  await new Promise(r => idp.server.listen(0, '127.0.0.1', r)); idp.issuer = 'http://127.0.0.1:' + idp.server.address().port; return idp;
}
async function boot(idp) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-'));
  const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, mode: 'oidc', sessionSecret: 'test-secret-test-secret-test-secret', oidc: { issuer: idp.issuer, clientId: 'cid', clientSecret: 's', scope: 'openid email', roleClaim: 'roles', adminValues: ['admin'], pmValues: ['pm'], managementValues: ['management'] } }));
  return new Promise(ok => app.server.listen(0, '127.0.0.1', () => { const port = app.server.address().port; app.cfg.baseUrl = 'http://127.0.0.1:' + port; ok({ ...app, port, close: () => new Promise(r => app.server.close(r)) }); }));
}
const raw = (s, p, cookie) => fetch('http://127.0.0.1:' + s.port + p, { redirect: 'manual', headers: cookie ? { cookie } : {} });
const cookiesOf = r => (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')]).filter(Boolean).map(c => c.split(';')[0]);
const jar = list => list.filter(c => !/=$/.test(c)).join('; ');
/* start a sign-in, let the mock provider answer with the claims, finish it */
async function signIn(s, idp, claims, o) {
  o = o || {}; const login = await raw(s, '/auth/login' + (o.silent === false ? '?silent=0' : ''), o.cookie), u = new URL(login.headers.get('location')), pend = cookiesOf(login).find(c => c.startsWith('pmp_oidc='));
  idp.next = { nonce: u.searchParams.get('nonce'), ...claims }; if (o.nonce) idp.next.nonce = o.nonce;
  const cb = await raw(s, '/auth/callback?code=abc&state=' + (o.state || u.searchParams.get('state')), o.noPending ? '' : pend); return { login: u, cb, cookies: cookiesOf(cb), session: cookiesOf(cb).find(c => c.startsWith('pmp_session=')) };
}

test('OIDC: sign-in works, roles come from the claim, state is in a signed cookie, session is 1 hour', async () => {
  const idp = await mockIdp(), s = await boot(idp); try {
    assert.match((await raw(s, '/')).headers.get('location'), /\/auth\/login/);
    const r = await signIn(s, idp, { email: 'boss@x.org', email_verified: true, name: 'Bo', roles: ['management'] });
    assert.strictEqual(r.login.searchParams.get('code_challenge_method'), 'S256'); assert.ok(r.login.searchParams.get('nonce'), 'a nonce is sent'); assert.strictEqual(r.cb.status, 302); assert.ok(r.session);
    const me = await (await raw(s, '/api/me', r.session)).json(); assert.strictEqual(me.role, 'management'); assert.strictEqual(me.canWrite, false);
    const exp = JSON.parse(Buffer.from(r.session.split('=')[1].split('.')[0], 'base64url').toString()).exp; assert.ok(exp - Date.now() <= 61 * 60e3 && exp - Date.now() > 55 * 60e3, 'session lasts about an hour');
    for (const [claim, want] of [[['admin'], 'admin'], [['pm'], 'pm']]) { const x = await signIn(s, idp, { email: want + '@x.org', email_verified: true, roles: claim }); assert.strictEqual((await (await raw(s, '/api/me', x.session)).json()).role, want); }
    const none = await signIn(s, idp, { email: 'rando@x.org', email_verified: true, roles: ['intern'] }); assert.strictEqual(none.cb.status, 403); assert.ok(!none.session);
    assert.strictEqual(s.server.listenerCount('request'), 1);
  } finally { await s.close(); idp.server.close(); } });

test('OIDC: a wrong nonce is refused', async () => {
  const idp = await mockIdp(), s = await boot(idp); try {
    const r = await signIn(s, idp, { email: 'a@x.org', email_verified: true, roles: ['pm'] }, { nonce: 'not-the-one-we-sent' }); assert.strictEqual(r.cb.status, 401); assert.ok(!r.session);
    const none = await signIn(s, idp, { email: 'a@x.org', email_verified: true, roles: ['pm'] }); assert.ok(none.session, 'control: the right nonce works');
    idp.next = { email: 'a@x.org', email_verified: true, roles: ['pm'] }; const l = await raw(s, '/auth/login'); const st = new URL(l.headers.get('location')).searchParams.get('state'); const pend = cookiesOf(l).find(c => c.startsWith('pmp_oidc='));
    assert.strictEqual((await raw(s, '/auth/callback?code=abc&state=' + st, pend)).status, 401, 'an id token with no nonce is refused');
  } finally { await s.close(); idp.server.close(); } });

test('OIDC: an unverified or missing email is refused', async () => {
  const idp = await mockIdp(), s = await boot(idp); try {
    for (const c of [{ email: 'a@x.org', email_verified: false, roles: ['pm'] }, { email: 'a@x.org', roles: ['pm'] }, { email: 'a@x.org', email_verified: 'false', roles: ['pm'] }]) { const r = await signIn(s, idp, c); assert.strictEqual(r.cb.status, 403, JSON.stringify(c)); assert.ok(!r.session); }
    assert.strictEqual((await signIn(s, idp, { email_verified: true, roles: ['pm'] })).cb.status, 401, 'no email at all');
  } finally { await s.close(); idp.server.close(); } });

test('OIDC: state must match the cookie, and the cookie cannot be forged', async () => {
  const idp = await mockIdp(), s = await boot(idp); try {
    const ok = { email: 'a@x.org', email_verified: true, roles: ['pm'] };
    assert.strictEqual((await signIn(s, idp, ok, { state: 'someone-elses-state' })).cb.status, 400);
    assert.strictEqual((await signIn(s, idp, ok, { noPending: true })).cb.status, 400, 'no cookie, no sign-in');
    const forged = 'pmp_oidc=' + Buffer.from(JSON.stringify({ state: 'x', nonce: 'y', verifier: 'z', exp: Date.now() + 1e6, __s: 1 })).toString('base64url') + '.AAAA';
    idp.next = { ...ok, nonce: 'y' }; assert.strictEqual((await raw(s, '/auth/callback?code=abc&state=x', forged)).status, 400);
    const l = await raw(s, '/auth/login'); const pend = cookiesOf(l).find(c => c.startsWith('pmp_oidc=')), st = new URL(l.headers.get('location')).searchParams.get('state');
    s.auth.cfg.sessionHours = 12; const stale = 'pmp_oidc=' + s.auth.signed({ state: st, nonce: 'n', verifier: 'v' }, -1); assert.strictEqual((await raw(s, '/auth/callback?code=abc&state=' + st, stale)).status, 400, 'an old sign-in state is refused');
    assert.ok(pend);
    const sess = 'pmp_oidc=' + s.auth.sign({ sub: 'a@x.org', role: 'admin' }); assert.strictEqual((await raw(s, '/api/me', sess)).status, 401, 'a session token is not a sign-in state, and the reverse');
  } finally { await s.close(); idp.server.close(); } });

test('OIDC: silent sign-in is tried first once a person has signed in before', async () => {
  const idp = await mockIdp(), s = await boot(idp); try {
    const first = await signIn(s, idp, { email: 'a@x.org', email_verified: true, roles: ['pm'] }); assert.ok(!first.login.searchParams.get('prompt'), 'first time is interactive'); assert.ok(first.cookies.includes('pmp_sso=1'));
    const again = await raw(s, '/auth/login', 'pmp_sso=1'); assert.strictEqual(new URL(again.headers.get('location')).searchParams.get('prompt'), 'none');
    const pend = cookiesOf(again).find(c => c.startsWith('pmp_oidc=')), st = new URL(again.headers.get('location')).searchParams.get('state');
    const back = await raw(s, '/auth/callback?error=login_required&state=' + st, pend); assert.strictEqual(back.status, 302); assert.match(back.headers.get('location'), /\/auth\/login\?silent=0/);
    const interactive = await raw(s, '/auth/login?silent=0', 'pmp_sso=1'); assert.ok(!new URL(interactive.headers.get('location')).searchParams.get('prompt'));
    const expired = 'pmp_session=' + s.auth.sign({ sub: 'a@x.org', role: 'pm' }, -1); assert.strictEqual((await raw(s, '/', expired)).status, 302, 'after the hour the browser goes back to the provider');
  } finally { await s.close(); idp.server.close(); } });
