'use strict';
/* Phase 4: nothing is written to Jira or Confluence without a one-time approval for exactly that content. */
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { createServer, configFromEnv } = require('../server/index'); const { hashOf } = require('../server/lib/approvals');
let chromium = null; try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(require('child_process').execSync('npm root -g').toString().trim() + '/playwright').chromium; } catch (e2) { /* not installed */ } }
const PW = 'a long password 1';

async function boot() {
  const seen = []; const fake = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { seen.push(q.method + ' ' + q.url + ' ' + b); r.setHeader('content-type', 'application/json');
    if (/\/board\?/.test(q.url)) return r.end(JSON.stringify({ values: [{ id: 7, type: 'scrum' }] })); if (/\/board\/7\/sprint/.test(q.url)) return r.end(JSON.stringify({ values: [{ id: 11, name: 'Sprint 1', state: 'active' }, { id: 12, name: 'Sprint 2', state: 'future' }], isLast: true }));
    r.end(JSON.stringify({ id: '1', key: 'A-9', comments: [] })); }); }); await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmp-')); const app = createServer(configFromEnv({}, { dataDir: dir, port: 0, sessionSecret: 'test-secret-test-secret-test-secret', jira: { site: 'http://127.0.0.1:' + fake.address().port, email: 'a@b.c', token: 'tok' } }));
  await new Promise(ok => app.server.listen(0, '127.0.0.1', ok)); const base = 'http://127.0.0.1:' + app.server.address().port; app.cfg.baseUrl = base;
  const call = async (p, body, cookie, hdr) => { const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}), ...(hdr || {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } return { status: r.status, json: j, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  const admin = (await call('/auth/setup', { name: 'Ann', email: 'ann@x.org', password: 'correct horse battery' })).cookie; const ck = {};
  for (const [e, r] of [['pia@x.org', 'pm'], ['pat@x.org', 'pm'], ['mia@x.org', 'management']]) { await call('/api/users', { action: 'add', email: e, name: e.split('@')[0], password: PW, role: r }, admin); ck[e.split('@')[0]] = (await call('/auth/login', { email: e, password: PW })).cookie; }
  await call('/api/db/set', { path: 'projects/pa/project/scope', data: { a: 1 } }, ck.pia);
  await call('/api/db/set', { path: 'projects/pa/project/integrations', data: { jira: { projectKey: 'ABC', cloudId: 'c' }, confluence: { spaceId: '55' } } }, ck.pia);
  await call('/api/db/set', { path: 'projects/pa/project/jira_fields', data: { map: { priority: 'priority', points: 'customfield_10016' }, extra: [{ id: 'customfield_10099', label: 'Team' }], fill: { customfield_10050: 'Plan' } } }, ck.pia);
  return { base, call, ck, admin, seen, app, close: async () => { await new Promise(r => app.server.close(r)); fake.close(); } };
}
const P = { 'x-pmp-project': 'pa' };
const tokenFor = async (S, cookie, tool, input) => (await S.call('/api/approve', { items: [{ tool, hash: hashOf(tool, input) }] }, cookie, P)).json;
const run = (S, cookie, tool, input, tk) => S.call('/api/mcp/' + tool, input, cookie, { ...P, ...(tk ? { 'x-pmp-approval': tk } : {}) });

test('a Jira or Confluence change without a valid approval is refused, and a token works once', async () => {
  const S = await boot(); try {
    const cm = { issueIdOrKey: 'ABC-1', commentBody: 'Hello' };
    let r = await run(S, S.ck.pia, 'addCommentToJiraIssue', cm); assert.strictEqual(r.status, 403); assert.strictEqual(r.json.code, 'not_approved'); assert.match(r.json.error, /wasn't approved/);
    assert.strictEqual((await run(S, S.ck.pia, 'addCommentToJiraIssue', cm, 'made-up-token')).status, 403);
    const t = await tokenFor(S, S.ck.pia, 'addCommentToJiraIssue', cm); assert.ok(t.token);
    assert.strictEqual((await run(S, S.ck.pia, 'addCommentToJiraIssue', cm, t.token)).status, 200, 'the approved change goes through');
    r = await run(S, S.ck.pia, 'addCommentToJiraIssue', cm, t.token); assert.strictEqual(r.status, 403, 'the same token a second time'); assert.strictEqual(r.json.code, 'not_approved');
    assert.strictEqual(S.seen.filter(x => /POST .*comment/.test(x)).length, 1, 'Jira was called once');
    const rows = S.app.audit.read({ limit: 100 }); assert.ok(rows.some(x => x.action === 'approval.issued' && x.user === 'pia@x.org')); assert.ok(rows.some(x => x.action === 'denied.jira.addCommentToJiraIssue' && /approved/.test(x.detail)));
  } finally { await S.close(); } });

test('a token is for one session, one action and one exact payload', async () => {
  const S = await boot(); try {
    const cm = { issueIdOrKey: 'ABC-1', commentBody: 'Hello' }, t = await tokenFor(S, S.ck.pia, 'addCommentToJiraIssue', cm);
    assert.strictEqual((await run(S, S.ck.pat, 'addCommentToJiraIssue', cm, t.token)).status, 403, 'another person cannot use it');
    assert.strictEqual((await run(S, S.ck.pia, 'addCommentToJiraIssue', { ...cm, commentBody: 'Hello and more' }, t.token)).status, 403, 'a changed payload');
    assert.strictEqual((await run(S, S.ck.pia, 'transitionJiraIssue', { issueIdOrKey: 'ABC-1', transition: { id: '3' } }, t.token)).status, 403, 'another action');
    assert.strictEqual((await run(S, S.ck.pia, 'addCommentToJiraIssue', cm, t.token)).status, 200, 'and the real one still works after those attempts');
    const s2 = (await S.call('/auth/login', { email: 'pia@x.org', password: PW })).cookie; const t2 = await tokenFor(S, S.ck.pia, 'addCommentToJiraIssue', cm);
    assert.strictEqual((await run(S, s2, 'addCommentToJiraIssue', cm, t2.token)).status, 403, 'a token does not move to another sign-in');
    const old = S.app.approvals; assert.ok(!old || true);
  } finally { await S.close(); } });

test('one token can cover a listed batch, each item once, and nothing more', async () => {
  const S = await boot(); try {
    const items = [1, 2, 3].map(n => ({ tool: 'addCommentToJiraIssue', input: { issueIdOrKey: 'ABC-' + n, commentBody: 'c' + n } }));
    const t = (await S.call('/api/approve', { items: items.map(i => ({ tool: i.tool, hash: hashOf(i.tool, i.input) })) }, S.ck.pia, P)).json; assert.strictEqual(t.items, 3);
    for (const i of items) assert.strictEqual((await run(S, S.ck.pia, i.tool, i.input, t.token)).status, 200);
    assert.strictEqual((await run(S, S.ck.pia, items[0].tool, items[0].input, t.token)).status, 403, 'a fourth use');
    assert.strictEqual((await run(S, S.ck.pia, items[0].tool, { ...items[0].input, commentBody: 'zzz' }, (await tokenFor(S, S.ck.pia, items[0].tool, items[1].input)).token)).status, 403, 'an item that was not listed');
    assert.strictEqual((await S.call('/api/approve', { items: [{ tool: 'searchJiraIssuesUsingJql', hash: hashOf('x', {}) }] }, S.ck.pia, P)).status, 400, 'reads need no approval, so none is given');
  } finally { await S.close(); } });

test('Management and signed-out callers cannot get an approval at all; reads need none', async () => {
  const S = await boot(); try {
    const cm = { issueIdOrKey: 'ABC-1', commentBody: 'x' };
    assert.strictEqual((await S.call('/api/approve', { items: [{ tool: 'addCommentToJiraIssue', hash: hashOf('addCommentToJiraIssue', cm) }] }, S.ck.mia, P)).status, 403);
    assert.strictEqual((await S.call('/api/approve', { items: [{ tool: 'addCommentToJiraIssue', hash: hashOf('addCommentToJiraIssue', cm) }] }, '', P)).status, 401);
    assert.strictEqual((await run(S, S.ck.mia, 'searchJiraIssuesUsingJql', { jql: 'project = ABC' })).status, 200);
    assert.strictEqual((await run(S, S.ck.pia, 'getJiraBoardSprints', { projectKey: 'ABC' })).status, 200, 'a read-only sprint lookup needs no approval');
    const sp = (await run(S, S.ck.pia, 'getJiraBoardSprints', { projectKey: 'ABC' })).json.payload.sprints; assert.deepStrictEqual(sp.map(s => s.name), ['Sprint 1', 'Sprint 2']);
    assert.ok(S.seen.every(x => !/^(PUT|POST|DELETE) .*\/(issue|pages)/.test(x)), 'finding sprints wrote nothing to Jira');
  } finally { await S.close(); } });

test('editJiraIssue refuses a field PM Pilot does not manage, even with a valid approval', async () => {
  const S = await boot(); try {
    for (const fields of [{ summary: 'new title' }, { project: { key: 'ZZZ' } }, { reporter: { accountId: 'x' } }, { security: { id: '1' } }, { description: 'ok', status: { name: 'Done' } }]) {
      const inp = { issueIdOrKey: 'ABC-1', fields }, t = await tokenFor(S, S.ck.pia, 'editJiraIssue', inp); const r = await run(S, S.ck.pia, 'editJiraIssue', inp, t.token); assert.strictEqual(r.status, 403, JSON.stringify(fields)); assert.strictEqual(r.json.code, 'not_allowed'); assert.match(r.json.error, /not one PM Pilot manages/);
      assert.strictEqual((await run(S, S.ck.pia, 'editJiraIssue', { issueIdOrKey: 'ABC-1', fields: { labels: ['x'] } }, t.token)).status, 403, 'the token is for that payload only'); }
    assert.ok(S.seen.every(x => !/^PUT/.test(x)), 'nothing reached Jira');
    for (const fields of [{ description: 'd' }, { duedate: '2026-12-01' }, { labels: ['owner-ann'] }, { customfield_10020: 12 }, { customfield_10021: null }, { assignee: { accountId: 'u' } }, { customfield_10099: 'Core' }]) { const inp = { issueIdOrKey: 'ABC-1', fields, contentFormat: 'markdown' }; assert.strictEqual((await run(S, S.ck.pia, 'editJiraIssue', inp, (await tokenFor(S, S.ck.pia, 'editJiraIssue', inp)).token)).status, 200, JSON.stringify(fields)); }
    const e = { issueIdOrKey: 'ABC-1', fields: { description: 'd' }, update: { labels: [{ add: 'x' }] } }; assert.strictEqual((await run(S, S.ck.pia, 'editJiraIssue', e, (await tokenFor(S, S.ck.pia, 'editJiraIssue', e)).token)).status, 403, 'no extra top-level options');
    const o = { issueIdOrKey: 'OTHER-5', fields: { description: 'd' } }; assert.strictEqual((await run(S, S.ck.pia, 'editJiraIssue', o, (await tokenFor(S, S.ck.pia, 'editJiraIssue', o)).token)).status, 403, 'an item of another Jira project');
  } finally { await S.close(); } });

test('createJiraIssue accepts only fields from Connection mapping and "Fill when pushing new work"', async () => {
  const S = await boot(); try {
    const base = { projectKey: 'ABC', issueTypeName: 'Story', summary: 'S' }; const go = async inp => run(S, S.ck.pia, 'createJiraIssue', inp, (await tokenFor(S, S.ck.pia, 'createJiraIssue', inp)).token);
    assert.strictEqual((await go({ ...base, additional_fields: { labels: ['a'], duedate: '2026-12-01', priority: { name: 'High' }, customfield_10016: 3, customfield_10099: 'x', customfield_10050: 'Plan' } })).status, 200, 'mapped, extra, fill and the standard few');
    for (const af of [{ reporter: { accountId: 'x' } }, { security: { id: 1 } }, { customfield_55555: 'hidden' }, { project: { key: 'ZZZ' } }]) { const r = await go({ ...base, additional_fields: af }); assert.strictEqual(r.status, 403, JSON.stringify(af)); assert.strictEqual(r.json.code, 'not_allowed'); }
    assert.strictEqual((await go({ ...base, projectKey: 'ZZZ' })).status, 403, 'only this project\'s Jira project'); assert.strictEqual((await go({ ...base, issuelinks: [1] })).status, 403, 'no unknown options');
    assert.strictEqual((await go({ ...base, parent: 'ABC-2', description: 'd', assignee_account_id: 'u', transition: { id: '11' } })).status, 200);
    const cp = { spaceId: '99', title: 'T', body: '<p>x</p>' }; assert.strictEqual((await run(S, S.ck.pia, 'createConfluencePage', cp, (await tokenFor(S, S.ck.pia, 'createConfluencePage', cp)).token)).status, 403, 'only the project\'s Confluence space');
    const cp2 = { ...cp, spaceId: '55' }; assert.strictEqual((await run(S, S.ck.pia, 'createConfluencePage', cp2, (await tokenFor(S, S.ck.pia, 'createConfluencePage', cp2)).token)).status, 200);
  } finally { await S.close(); } });

test('in the browser: a script-made click cannot approve a change; a real click can, and the server sees the right hash', { skip: !chromium }, async () => {
  const S = await boot(); const browser = await chromium.launch(); try {
    const ctx = await browser.newContext(); const page = await ctx.newPage(); await page.goto(S.base + '/'); await page.fill('#email', 'pia@x.org'); await page.fill('#pw', PW); await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.pmpMe && window.pmpGateOpen === true, null, { timeout: 15000 }); await page.waitForLoadState('networkidle');
    const call = () => page.evaluate(async () => { try { const m = await window.claude.use('mcp'); const r = await m.callTool('Atlassian', 'addCommentToJiraIssue', { cloudId: 'c', issueIdOrKey: 'ABC-1', commentBody: 'Hi é "q"', contentFormat: 'markdown' }); return { ok: true, r }; } catch (e) { return { ok: false, code: e.code, msg: e.message }; } });
    await page.evaluate(() => { document.body.click(); document.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    let r = await call(); assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'not_approved'); assert.match(r.msg, /wasn't approved/); assert.strictEqual(S.seen.filter(x => /comment/.test(x)).length, 0, 'nothing was sent');
    await page.mouse.click(5, 5); r = await call(); assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.strictEqual(S.seen.filter(x => /POST .*comment/.test(x)).length, 1, 'a real click approves it, with the same hash on both sides');
    const batch = await page.evaluate(async () => { try { return await window.pmpApproveBatch([{ tool: 'addCommentToJiraIssue', input: { issueIdOrKey: 'ABC-2', commentBody: 'b' } }]); } catch (e) { return e.code; } }); assert.strictEqual(batch, 1);
    const h = await page.evaluate(async () => { const m = await window.claude.use('mcp'); try { await m.callTool('A', 'editJiraIssue', { issueIdOrKey: 'ABC-1', fields: { summary: 'x' } }); return 'sent'; } catch (e) { return e.code; } }); assert.strictEqual(h, 'not_allowed');
  } finally { await browser.close(); await S.close(); } });
