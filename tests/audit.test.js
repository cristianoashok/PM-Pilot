'use strict';
/* The audit log: written by the server, append only, only an Admin reads it. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { createServer, configFromEnv } = require('../server/index'); const { hashOf } = require('../server/lib/approvals');

function boot(over) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, Object.assign({ dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret' }, over)));
  return new Promise(ok => app.server.listen(0, '127.0.0.1', () => { const port = app.server.address().port; app.cfg.baseUrl = 'http://127.0.0.1:' + port; ok({ ...app, port, dir, close: () => new Promise(r => app.server.close(r)) }); }));
}
async function call(s, p, o) {
  o = o || {}; const r = await fetch('http://127.0.0.1:' + s.port + p, { method: o.body ? 'POST' : 'GET', redirect: 'manual', headers: { 'content-type': 'application/json', origin: s.cfg.baseUrl, ...(o.cookie ? { cookie: o.cookie } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* not json */ } return { status: r.status, json: j, text: t, cookie: (r.headers.get('set-cookie') || '').split(';')[0], headers: r.headers };
}
const PW = 'a long password 1';
async function team(s) { const admin = (await call(s, '/auth/setup', { body: { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' } })).cookie, out = { admin };
  for (const [e, r] of [['pia@x.org', 'pm'], ['mia@x.org', 'management']]) { await call(s, '/api/users', { cookie: admin, body: { action: 'add', email: e, name: e.split('@')[0], password: PW, role: r } }); out[e.split('@')[0]] = (await call(s, '/auth/login', { body: { email: e, password: PW } })).cookie; } return out; }
const put = (s, c, p, data) => call(s, '/api/db/set', { cookie: c, body: { path: p, data: data || { v: 1 } } });
const log = (s, q) => s.audit.read(q || { limit: 1000 });

test('an activity entry cannot be set, changed or deleted from the browser', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/project/scope', { a: 1 });
    const added = await call(s, '/api/audit', { cookie: t.pia, body: { project: 'pa', action: 'Approved a Jira update', detail: 'ABC-1', kind: 'jira' } }); assert.strictEqual(added.status, 200); const id = added.json.id; assert.ok(id);
    const p = 'projects/pa/activity/' + id;
    for (const [op, body] of [['set', { path: p, data: { action: 'nothing happened' } }], ['update', { path: p, data: { action: 'nothing happened' } }], ['delete', { path: p }], ['add', { path: 'projects/pa/activity', data: { who: 'Someone else', action: 'forged' } }], ['set', { path: 'projects/pa/activity/new1', data: { who: 'x' } }]]) {
      assert.strictEqual((await call(s, '/api/db/' + op, { cookie: t.pia, body })).status, 403, op + ' on activity'); assert.strictEqual((await call(s, '/api/db/' + op, { cookie: t.admin, body })).status, 403, op + ' as Admin'); }
    const still = await call(s, '/api/db/get?path=' + encodeURIComponent(p), { cookie: t.pia }); assert.strictEqual(still.json.data.action, 'Approved a Jira update', 'it is still there, unchanged');
    assert.strictEqual((await call(s, '/api/db/query', { cookie: t.pia, body: { path: 'projects/pa/activity', query: {} } })).json.rows.length, 1, 'and readable by the project');
    assert.ok(log(s, { action: 'denied.db' }).length >= 4, 'each attempt is in the audit log');
  } finally { await s.close(); } });

test('the server stamps who and when on client events; the browser cannot choose them', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/x', { a: 1 }); const before = Date.now();
    const r = await call(s, '/api/audit', { cookie: t.pia, body: { project: 'pa', action: 'Exported the RTM', kind: 'file', who: 'Ann (Admin)', user: 'ann@x.org', by: 'ann@x.org', at: '2001-01-01T00:00:00Z', n: 1, ok: true } });
    const e = (await call(s, '/api/db/get?path=' + encodeURIComponent('projects/pa/activity/' + r.json.id), { cookie: t.pia })).json.data;
    assert.strictEqual(e.by, 'pia@x.org'); assert.strictEqual(e.who, 'pia'); assert.ok(Date.parse(e.at) >= before - 1000, 'time is the server\'s'); const line = log(s, { action: 'client.' })[0]; assert.strictEqual(line.user, 'pia@x.org'); assert.ok(Date.parse(line.at) >= before - 1000);
    assert.strictEqual((await call(s, '/api/audit', { cookie: t.pat || t.mia, body: { project: 'pa', action: 'x' } })).status, 200, 'management may report that they exported something');
    assert.strictEqual((await call(s, '/api/audit', { cookie: t.mia, body: { project: 'nope', action: 'x' } })).status, 403, 'but not for a project that does not exist');
    assert.strictEqual((await call(s, '/api/audit', { cookie: t.pia, body: { project: 'pa' } })).status, 400);
    assert.strictEqual((await call(s, '/api/audit', { body: { project: 'pa', action: 'x' } })).status, 401, 'signed in only');
  } finally { await s.close(); } });

test('the server logs every write it handles, with user, time, project, action and target', async () => {
  const fake = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ id: '1', key: 'A-9', comments: [] })); }); }); await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const s = await boot({ jira: { site: 'http://127.0.0.1:' + fake.address().port, email: 'a@b.c', token: 'tok-secret-123' } }); try {
    const t = await team(s); const T0 = Date.now();
    await put(s, t.pia, 'projects/pa/project/scope', { text: 'SECRET DOCUMENT TEXT' }); await call(s, '/api/db/update', { cookie: t.pia, body: { path: 'projects/pa/project/scope', data: { b: 1 } } }); await call(s, '/api/db/add', { cookie: t.pia, body: { path: 'projects/pa/notes', data: { n: 1 } } }); await call(s, '/api/db/delete', { cookie: t.pia, body: { path: 'projects/pa/notes/zzz' } });
    const approved = async (tool, input) => { const tk = (await call(s, '/api/approve', { cookie: t.pia, body: { items: [{ tool, hash: hashOf(tool, input) }] } })).json.token; const r = await fetch('http://127.0.0.1:' + s.port + '/api/mcp/' + tool, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.cfg.baseUrl, cookie: t.pia, 'x-pmp-approval': tk }, body: JSON.stringify(input) }); return r.status; };
    assert.strictEqual(await approved('addCommentToJiraIssue', { issueIdOrKey: 'A-1', commentBody: 'PRIVATE COMMENT BODY' }), 200); assert.strictEqual(await approved('createConfluencePage', { spaceId: '1', title: 'T', body: 'PRIVATE PAGE BODY' }), 200);
    await call(s, '/api/mcp/searchJiraIssuesUsingJql', { cookie: t.mia, body: { jql: 'project = A' } }); await call(s, '/api/mcp/editJiraIssue', { cookie: t.mia, body: { issueIdOrKey: 'A-1', fields: {} } });
    await call(s, '/api/access', { cookie: t.admin, body: { action: 'members', pid: 'pa', owners: ['pia@x.org'], pms: [], viewers: ['mia@x.org'] } });
    await call(s, '/auth/login', { body: { email: 'pia@x.org', password: 'wrong wrong wrong' } });
    const rows = log(s); const has = (a, f) => rows.find(r => r.action === a && (!f || f(r)));
    assert.ok(has('db.set', r => r.user === 'pia@x.org' && r.project === 'pa' && r.target === 'project/scope' && r.kind === 'write')); assert.ok(has('db.update')); assert.ok(has('db.add')); assert.ok(has('db.delete'));
    assert.ok(has('jira.addCommentToJiraIssue', r => r.target === 'A-1' && r.user === 'pia@x.org' && r.kind === 'write')); assert.ok(has('confluence.createConfluencePage', r => r.kind === 'write'));
    assert.ok(has('jira.searchJiraIssuesUsingJql', r => r.user === 'mia@x.org' && r.kind === 'read')); assert.ok(has('denied.jira.editJiraIssue', r => r.user === 'mia@x.org' && r.ok === false));
    assert.ok(has('access.members', r => r.project === 'pa' && /viewers: mia@x.org/.test(r.detail))); assert.ok(has('auth.login', r => r.user === 'pia@x.org')); assert.ok(has('auth.login_failed', r => r.user === 'pia@x.org' && r.ok === false)); assert.ok(has('user.add', r => r.target === 'pia@x.org' && !/password|long password/.test(r.detail)));
    assert.ok(rows.every(r => Date.parse(r.at) >= T0 - 5000 && r.ip !== undefined && r.n > 0), 'time and place come from the server');
    const raw = fs.readFileSync(path.join(s.dir, 'audit.log'), 'utf8'); for (const bad of ['SECRET DOCUMENT TEXT', 'PRIVATE COMMENT BODY', 'PRIVATE PAGE BODY', 'tok-secret-123', PW, 'correct horse battery', 'wrong wrong wrong']) assert.ok(!raw.includes(bad), 'the log never holds: ' + bad);
    assert.strictEqual(fs.statSync(path.join(s.dir, 'audit.log')).mode & 0o777, 0o600);
  } finally { await s.close(); fake.close(); } });

test('only an Admin can read, filter or export the audit log', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'projects/pa/project/scope', { a: 1 });
    for (const c of [t.pia, t.mia]) { assert.strictEqual((await call(s, '/api/audit', { cookie: c })).status, 403); assert.strictEqual((await call(s, '/audit', { cookie: c })).status, 404); assert.strictEqual((await call(s, '/api/audit?format=csv', { cookie: c })).status, 403); }
    assert.strictEqual((await call(s, '/api/audit')).status, 401);
    const v = await call(s, '/api/audit?project=pa', { cookie: t.admin }); assert.strictEqual(v.status, 200); assert.ok(v.json.rows.length >= 1 && v.json.rows.every(r => r.project === 'pa')); assert.strictEqual(v.json.integrity.ok, true);
    assert.ok((await call(s, '/api/audit?user=pia@x.org&action=db.', { cookie: t.admin })).json.rows.every(r => r.user === 'pia@x.org' && r.action.startsWith('db.')));
    const csv = await call(s, '/api/audit?format=csv', { cookie: t.admin }); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.text, /^n,at,user,role,action/); const js = await call(s, '/api/audit?format=json', { cookie: t.admin }); assert.ok(Array.isArray(js.json));
    assert.ok(log(s, { action: 'audit.' }).length >= 3, 'reading and exporting the log is itself logged');
    assert.strictEqual((await call(s, '/audit', { cookie: t.admin })).status, 200);
    for (const p of ['audit.log', 'audit', 'workspace/../audit.log', 'projects/pa/../../audit.log']) assert.ok([400, 403].includes((await call(s, '/api/db/get?path=' + encodeURIComponent(p), { cookie: t.admin })).status), p);
    assert.strictEqual((await call(s, '/audit.log', { cookie: t.admin })).status, 404, 'not served as a file either');
  } finally { await s.close(); } });

test('a changed, removed or reordered line is detected', async () => {
  const s = await boot(); try {
    const t = await team(s); for (let i = 0; i < 5; i++) await put(s, t.pia, 'projects/pa/doc' + i, { i });
    assert.strictEqual(s.audit.verify().ok, true); const f = path.join(s.dir, 'audit.log'), orig = fs.readFileSync(f, 'utf8'), lines = orig.split('\n').filter(Boolean);
    const check = async (text, why) => { fs.writeFileSync(f, text); const v = (await call(s, '/api/audit', { cookie: t.admin })).json.integrity; assert.strictEqual(v.ok, false, why); fs.writeFileSync(f, orig); };
    await check((() => { const k = lines.findIndex(l => l.includes('"user":"pia@x.org"')); assert.ok(k >= 0); return lines.map((l, i) => i === k ? l.replace('"user":"pia@x.org"', '"user":"ann@x.org"') : l).join('\n') + '\n'; })(), 'a changed name');
    await check(lines.filter((l, i) => i !== 4).join('\n') + '\n', 'a removed line'); await check([lines[2], lines[1], ...lines.slice(3), ...lines.slice(0, 1)].slice(0, lines.length).join('\n') + '\n', 'a reordered line');
    await check(lines.slice(0, -1).join('\n') + '\n' + lines[lines.length - 1].replace('"ok":true', '"ok":false') + '\n', 'a changed flag');
    assert.strictEqual(s.audit.verify().ok, true, 'and the real file is fine again');
  } finally { await s.close(); } });

test('deleting a project, or clearing data in the browser, never touches the audit log or the activity lines', async () => {
  const s = await boot(); try {
    const t = await team(s); await put(s, t.pia, 'workspace/projects', { list: [{ id: 'pa', name: 'Alpha' }] }); await put(s, t.pia, 'projects/pa/project/scope', { a: 1 });
    const act = await call(s, '/api/audit', { cookie: t.pia, body: { project: 'pa', action: 'Did a thing', kind: 'project' } }); const before = s.audit.read({ limit: 1000 }).length;
    await put(s, t.pia, 'workspace/projects', { list: [] });
    assert.ok(!s.store.hasPrefix('projects/pa/project'), 'the project data is gone'); assert.ok(s.store.get('projects/pa/activity/' + act.json.id).exists, 'its activity line is kept');
    const after = s.audit.read({ limit: 1000 }); assert.ok(after.length > before); assert.ok(after.some(r => r.action === 'project.delete' && r.project === 'pa' && r.user === 'pia@x.org')); assert.ok(after.some(r => r.action === 'client.project'), 'the earlier lines are still there');
    assert.strictEqual(s.audit.verify().ok, true);
  } finally { await s.close(); } });
