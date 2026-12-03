'use strict';
/* A small fake Asana for tests: the same endpoints and field names the real API uses, with made-up projects. No network. */
const http = require('http');
function build(mode, move) {
  const sections = mode === 'plain' ? ['Untitled section'] : ['To do', 'Doing', 'In review', 'Waiting on client', 'Done'];
  const people = [{ gid: '11', name: 'Ray Kim', email: 'ray@acme.com' }, { gid: '12', name: 'Zed Q', email: 'zed@acme.com' }, { gid: '13', name: 'Mia Wu', email: 'mia@acme.com' }];
  const cfs = [{ gid: '901', name: 'Priority', resource_subtype: 'enum' }, { gid: '902', name: 'Story points', resource_subtype: 'number' }].concat(mode === 'statusfield' ? [{ gid: '903', name: 'Status', resource_subtype: 'enum' }] : []);
  const tasks = []; const N = 30;
  for (let i = 1; i <= N; i++) {
    const c = i % 10; let sec = c <= 2 ? 'To do' : c <= 5 ? 'Doing' : c === 6 ? 'In review' : c === 7 ? 'Waiting on client' : 'Done'; if (mode === 'plain') sec = 'Untitled section';
    const completed = sec === 'Done' || (mode === 'plain' && i % 4 === 0) || (sec === 'Doing' && i === 4);
    const t = { gid: String(1000 + i), name: 'Task ' + i, completed, completed_at: completed ? '2026-11-0' + (1 + i % 8) + 'T10:00:00.000Z' : null, due_on: '2026-12-' + String(i % 27 + 1).padStart(2, '0'), start_on: mode === 'nostart' ? null : '2026-11-' + String(Math.max(1, i % 27 - 3)).padStart(2, '0'), modified_at: '2026-11-10T09:00:00.000Z', notes: 'Notes for task ' + i, resource_subtype: i % 15 === 0 ? 'milestone' : 'default_task', permalink_url: 'https://app.asana.com/0/1/' + (1000 + i), assignee: people[i % 3], tags: i % 5 === 0 ? [{ name: 'launch' }] : [], parent: null,
      dependencies: sec === 'Waiting on client' ? [{ gid: '1001' }] : [], memberships: [{ project: { gid: '555' }, section: { name: sec } }], estimated_minutes: i % 4 ? 480 : null, actual_time_minutes: i % 4 ? 240 : null,
      custom_fields: [{ gid: '901', name: 'Priority', resource_subtype: 'enum', enum_value: { name: i % 3 ? 'Medium' : 'High' } }, { gid: '902', name: 'Story points', resource_subtype: 'number', number_value: i % 5 ? 3 : null }] };
    if (mode === 'statusfield') t.custom_fields.push({ gid: '903', name: 'Status', resource_subtype: 'enum', enum_value: { name: completed ? 'Shipped' : i % 2 ? 'Working' : 'Not started' } });
    if (move && move[t.gid]) t.memberships[0].section.name = move[t.gid];
    tasks.push(t);
  }
  return { people, cfs, tasks };
}
function start(opts) {
  opts = opts || {}; const S = { mode: opts.mode || 'board', calls: [], token: opts.token || 'tok-asana', writes: [] };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); S.calls.push(req.method + ' ' + u.pathname + u.search);
    if (req.method !== 'GET') { S.writes.push(req.method + ' ' + u.pathname); res.writeHead(405); return res.end('{}'); }
    const send = (o, st) => { res.writeHead(st || 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== 'Bearer ' + S.token) return send({ errors: [{ message: 'Not Authorized' }] }, 401);
    const D = build(S.mode, S.move), p = u.pathname;
    if (p === '/workspaces') return send({ data: [{ gid: '77', name: 'Acme' }] });
    if (p === '/projects') return send({ data: [{ gid: '555', name: 'Website relaunch', archived: false }, { gid: '556', name: 'Old thing', archived: true }, { gid: '557', name: 'Q1 plan', archived: false }] });
    if (p === '/projects/555') return send({ data: { gid: '555', name: 'Website relaunch', custom_field_settings: D.cfs.map(c => ({ custom_field: c })) } });
    if (p === '/tasks') { const off = +(u.searchParams.get('offset') || 0), page = 12, rows = D.tasks.slice(off, off + page); return send({ data: rows, next_page: off + page < D.tasks.length ? { offset: String(off + page) } : null }); }
    send({ errors: [{ message: 'Not found' }] }, 404);
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ server, S, base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(r => server.close(r)) })));
}
module.exports = { start, build };
