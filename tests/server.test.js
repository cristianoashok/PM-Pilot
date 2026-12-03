'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { createServer, configFromEnv } = require('../server/index');

function boot(over) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-'));
  const app = createServer(configFromEnv({}, Object.assign({ dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }, over)));
  return new Promise(ok => app.server.listen(0, '127.0.0.1', () => { const port = app.server.address().port; app.cfg.baseUrl = 'http://127.0.0.1:' + port; ok({ ...app, port, dir, close: () => new Promise(r => app.server.close(r)) }); }));
}
async function call(s, p, o) {
  o = o || {}; const r = await fetch('http://127.0.0.1:' + s.port + p, { method: o.body ? 'POST' : 'GET', redirect: 'manual', headers: { 'content-type': 'application/json', origin: s.cfg.baseUrl, ...(o.cookie ? { cookie: o.cookie } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ }
  return { status: r.status, json: j, text: t, cookie: (r.headers.get('set-cookie') || '').split(';')[0], loc: r.headers.get('location') };
}

test('first visit asks for setup, then sign-in; app only loads signed in', async () => {
  const s = await boot(); try {
    let r = await call(s, '/'); assert.match(r.text, /Create the first account/);
    assert.strictEqual((await call(s, '/api/me')).status, 401);
    r = await call(s, '/auth/setup', { body: { name: 'Pat', email: 'pat@x.org', password: 'correct horse battery' } }); assert.strictEqual(r.status, 200);
    const c = r.cookie; r = await call(s, '/', { cookie: c }); assert.match(r.text, /\/door\.js/); assert.match(r.text, /<html|<!DOCTYPE|<!doctype/i); assert.match((await call(s, '/door.js', { cookie: c })).text, /window\.claude/);
    assert.strictEqual((await call(s, '/auth/setup', { body: { name: 'x', email: 'e@x.org', password: 'correct horse battery' } })).status, 403);
    assert.strictEqual((await call(s, '/auth/login', { body: { email: 'pat@x.org', password: 'wrong password!!' } })).status, 401);
    assert.strictEqual((await call(s, '/auth/login', { body: { email: 'pat@x.org', password: 'correct horse battery' } })).status, 200);
  } finally { await s.close(); } });

test('storage: set, get, update, add, query, delete, persistence', async () => {
  const s = await boot(); try {
    const c = (await call(s, '/auth/setup', { body: { name: 'Pat', email: 'pat@x.org', password: 'correct horse battery' } })).cookie, W = (p, b) => call(s, '/api/db/' + p, { cookie: c, body: b });
    await W('set', { path: 'projects/p1/project/scope', data: { a: 1, b: { c: 2 } } });
    assert.deepStrictEqual((await call(s, '/api/db/get?path=projects%2Fp1%2Fproject%2Fscope', { cookie: c })).json.data, { a: 1, b: { c: 2 } });
    await W('update', { path: 'projects/p1/project/scope', data: { 'b.c': 3, d: 4 } }); assert.deepStrictEqual((await call(s, '/api/db/get?path=projects/p1/project/scope', { cookie: c })).json.data, { a: 1, b: { c: 3 }, d: 4 });
    for (const n of [3, 1, 2]) await W('add', { path: 'projects/p1/notes', data: { n, tag: n > 1 ? 'x' : 'y' } });
    let q = (await W('query', { path: 'projects/p1/notes', query: { where: [['tag', '==', 'x']], orderBy: [['n', 'desc']], limit: 1 } })).json.rows; assert.deepStrictEqual(q.map(r => r.data.n), [3]);
    assert.strictEqual((await W('query', { path: 'projects/p1/notes', query: {} })).json.rows.length, 3);
    await W('set', { path: 'projects/p1/notes/n1/sub/x', data: { z: 1 } }); assert.strictEqual((await W('query', { path: 'projects/p1/notes', query: {} })).json.rows.length, 3, 'nested docs are not in the parent list');
    assert.strictEqual((await call(s, '/api/db/get?path=projects%2Fp1%2F..%2Fetc', { cookie: c })).status, 400);
    s.store.flush(); const again = JSON.parse(fs.readFileSync(path.join(s.dir, 'db.json'), 'utf8')); assert.ok(again.docs['projects/p1/project/scope']);
    await W('delete', { path: 'projects/p1/project/scope' }); assert.strictEqual((await call(s, '/api/db/get?path=projects/p1/project/scope', { cookie: c })).json.exists, false);
  } finally { await s.close(); } });

test('roles: admin manages people, pm writes their projects, management reads only, others get nothing', async () => {
  const s = await boot(); try {
    const ad = (await call(s, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } })).cookie;
    assert.strictEqual((await call(s, '/api/me', { cookie: ad })).json.role, 'admin', 'the first account is the Admin');
    for (const [e, r] of [['pia@x.org', 'pm'], ['mia@x.org', 'management'], ['sam@x.org', 'none']]) assert.strictEqual((await call(s, '/api/users', { cookie: ad, body: { action: 'add', email: e, name: e, password: 'a long password 1', role: r } })).status, 200);
    const pm = (await call(s, '/auth/login', { body: { email: 'pia@x.org', password: 'a long password 1' } })).cookie, mg = (await call(s, '/auth/login', { body: { email: 'mia@x.org', password: 'a long password 1' } })).cookie;
    assert.strictEqual((await call(s, '/auth/login', { body: { email: 'sam@x.org', password: 'a long password 1' } })).status, 403);
    assert.strictEqual((await call(s, '/api/db/set', { cookie: pm, body: { path: 'projects/p1/a/b', data: { x: 1 } } })).status, 200);
    assert.strictEqual((await call(s, '/api/db/get?path=projects/p1/a/b', { cookie: mg })).json.data.x, 1, 'management reads every project');
    assert.strictEqual((await call(s, '/api/db/set', { cookie: mg, body: { path: 'projects/p1/a/b', data: { x: 2 } } })).status, 403);
    assert.strictEqual((await call(s, '/api/mcp/addCommentToJiraIssue', { cookie: mg, body: {} })).status, 403);
    assert.strictEqual((await call(s, '/api/users', { cookie: mg })).status, 404, 'management cannot manage people');
    assert.strictEqual((await call(s, '/api/users', { cookie: pm })).status, 404, 'a PM cannot manage people');
    await call(s, '/api/users', { cookie: ad, body: { action: 'role', email: 'mia@x.org', role: 'none' } });
    assert.strictEqual((await call(s, '/api/db/get?path=projects/p1/a/b', { cookie: mg })).status, 403, 'a role change applies to a live session');
    assert.strictEqual((await call(s, '/api/users', { cookie: ad, body: { action: 'role', email: 'ann@x.org', role: 'none' } })).status, 400, 'the last Admin cannot be removed');
  } finally { await s.close(); } });

test('security: forged and expired sessions, cross-site writes, AI and Jira off', async () => {
  const s = await boot(); try {
    const pm = (await call(s, '/auth/setup', { body: { name: 'Pat', email: 'pat@x.org', password: 'correct horse battery' } })).cookie;
    assert.strictEqual((await call(s, '/api/me', { cookie: pm.slice(0, -3) + 'abc' })).status, 401);
    const old = 'pmp_session=' + s.auth.sign({ sub: 'pat@x.org' }, -1); assert.strictEqual((await call(s, '/api/me', { cookie: old })).status, 401);
    const r = await fetch('http://127.0.0.1:' + s.port + '/api/db/set', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: pm }, body: '{"path":"projects/p1/a/b","data":{}}' }); assert.strictEqual(r.status, 403);
    assert.strictEqual((await call(s, '/api/ai', { cookie: pm, body: { input: 'hi' } })).status, 503);
    assert.strictEqual((await call(s, '/api/mcp/searchJiraIssuesUsingJql', { cookie: pm, body: {} })).json.code, 'server_not_connected');
    assert.strictEqual((await call(s, '/index.html%2e%2e/x', { cookie: pm })).status, 404);
    let st = 0; for (let i = 0; i < 10; i++) st = (await call(s, '/auth/login', { body: { email: 'pat@x.org', password: 'nope nope nope' + i } })).status; assert.strictEqual(st, 429);
  } finally { await s.close(); } });

test('AI proxy sends the key from the server and maps tiers', async () => {
  const seen = []; const fake = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { seen.push({ key: q.headers['x-api-key'], body: JSON.parse(b) }); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ content: [{ type: 'text', text: 'hello' }], stop_reason: 'end_turn' })); }); });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const s = await boot({ anthropicKey: 'sk-test', anthropicBase: 'http://127.0.0.1:' + fake.address().port }); try {
    const pm = (await call(s, '/auth/setup', { body: { name: 'Pat', email: 'pat@x.org', password: 'correct horse battery' } })).cookie;
    const r = await call(s, '/api/ai', { cookie: pm, body: { input: 'Say hi', modelTier: 'quick' } }); assert.strictEqual(r.json.text, 'hello');
    assert.strictEqual(seen[0].key, 'sk-test'); assert.match(seen[0].body.model, /haiku/); assert.ok(!/sk-test/.test((await call(s, '/', { cookie: pm })).text), 'the key is never sent to the page');
  } finally { await s.close(); fake.close(); } });

test('Jira adapter calls the REST API with basic auth', async () => {
  const seen = []; const fake = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { seen.push({ url: q.url, method: q.method, auth: q.headers.authorization, body: b && JSON.parse(b) }); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(q.url.includes('search/jql') ? { issues: [{ key: 'A-1', fields: {} }], isLast: true } : {})); }); });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const s = await boot({ jira: { site: 'http://127.0.0.1:' + fake.address().port, email: 'a@b.c', token: 'tok' } }); try {
    const pm = (await call(s, '/auth/setup', { body: { name: 'Pat', email: 'pat@x.org', password: 'correct horse battery' } })).cookie;
    const r = await call(s, '/api/mcp/searchJiraIssuesUsingJql', { cookie: pm, body: { jql: 'project = A', fields: ['summary'] } });
    assert.strictEqual(r.json.payload.issues[0].key, 'A-1'); assert.strictEqual(r.json.payload.isLast, true); assert.strictEqual(seen[0].auth, 'Basic ' + Buffer.from('a@b.c:tok').toString('base64'));
  } finally { await s.close(); fake.close(); } });
