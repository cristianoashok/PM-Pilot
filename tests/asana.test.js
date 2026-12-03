'use strict';
/* The Asana tool: read only, Jira-shaped output, statuses from the board section or the Status field. Uses a fake Asana, never the network. */
const test = require('node:test'); const assert = require('node:assert');
const asana = require('../server/lib/asana'); const fake = require('./fixtures/asana-fake');
const cfgFor = f => ({ asana: { token: 'tok-asana', base: f.base } });

test('workspaces, projects (archived left out) and a project as Jira-shaped items, across pages', async () => {
  const f = await fake.start(); const cfg = cfgFor(f);
  try {
    assert.deepStrictEqual((await asana.callTool(cfg, 'getAsanaWorkspaces')).payload.workspaces, [{ gid: '77', name: 'Acme' }]);
    assert.deepStrictEqual((await asana.callTool(cfg, 'getAsanaProjects', { workspaceGid: '77' })).payload.projects.map(p => p.name), ['Website relaunch', 'Q1 plan']);
    const d = (await asana.callTool(cfg, 'getAsanaProjectData', { projectGid: '555' })).payload;
    assert.strictEqual(d.issues.length, 30, 'three pages of tasks are joined'); assert.strictEqual(d.statusSource, 'section');
    const st = Object.fromEntries(d.statuses.map(s => [s.name, [s.cat, s.hint]]));
    assert.deepStrictEqual(st.Done, ['done', ''], 'a section whose tasks are all completed is Done'); assert.deepStrictEqual(st['To do'], ['', 'To Do']); assert.deepStrictEqual(st.Doing, ['', 'In Progress']); assert.deepStrictEqual(st['In review'], ['', 'In Review']); assert.deepStrictEqual(st['Waiting on client'], ['', 'Blocked']);
    assert.ok(d.statuses.some(s => s.name === 'Completed' && s.synthetic), 'a completed task in an open section is Completed');
    const i = d.issues.find(x => x.key === '1007'); assert.strictEqual(i.fields.status.name, 'Waiting on client'); assert.deepStrictEqual(i.fields.issuelinks[0].inwardIssue, { key: '1001' }); assert.strictEqual(i.fields.issuelinks[0].type.name, 'Blocks');
    assert.strictEqual(i.fields.assignee.emailAddress.includes('@'), true); assert.ok(i.fields.priority.name); assert.ok(i.fields.customfield_902 === 3 || i.fields.customfield_902 === undefined);
    assert.ok(d.fields.some(x => x.id === 'start_on') && d.fields.some(x => x.id === 'customfield_902' && x.type === 'number') && d.fields.some(x => x.id === 'priority' && x.type === 'priority') && !d.fields.some(x => x.id === 'customfield_901'), 'Priority is Priority, points stay a custom number field');
    assert.strictEqual(d.issues.find(x => x.key === '1015').fields.issuetype.name, 'Milestone'); assert.strictEqual(d.people.length, 3);
    assert.deepStrictEqual(f.S.writes, [], 'nothing is ever written to Asana');
  } finally { await f.close(); }
});
test('a Status field is used when most tasks have it', async () => {
  const f = await fake.start({ mode: 'statusfield' });
  try { const d = (await asana.callTool(cfgFor(f), 'getAsanaProjectData', { projectGid: '555' })).payload; assert.strictEqual(d.statusSource, 'field'); const names = d.statuses.map(s => s.name); assert.ok(names.includes('Shipped') && names.includes('Working') && !names.includes('Doing')); assert.strictEqual(d.statuses.find(s => s.name === 'Shipped').cat, 'done'); } finally { await f.close(); }
});
test('a bad token, a missing token and a bad id are refused with plain codes', async () => {
  const f = await fake.start();
  try {
    await assert.rejects(() => asana.callTool({ asana: { token: 'nope', base: f.base } }, 'getAsanaWorkspaces'), e => e.code === 'needs_reauth');
    await assert.rejects(() => asana.callTool({ asana: { token: '', base: f.base } }, 'getAsanaWorkspaces'), e => e.code === 'server_not_connected');
    await assert.rejects(() => asana.callTool(cfgFor(f), 'getAsanaProjectData', { projectGid: '../x' }), e => e.status === 400);
    await assert.rejects(() => asana.callTool(cfgFor(f), 'createAsanaTask', {}), e => e.code === 'not_in_manifest');
  } finally { await f.close(); }
});
