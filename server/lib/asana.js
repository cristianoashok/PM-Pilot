'use strict';
/* Asana through its REST API. READ ONLY: there is no write call in this file.
   The app asks for a project and gets its tasks back in the same shape Jira's issues have, so one mapping page and one sync serve both tools.
   Sign-in is a personal access token held on the server (ASANA_TOKEN); it never reaches the browser. */
function client(cfg) {
  const a = cfg.asana || {};
  if (!a.token) throw Object.assign(new Error('Asana is not connected: set ASANA_TOKEN on the server.'), { status: 503, code: 'server_not_connected' });
  const base = (a.base || 'https://app.asana.com/api/1.0').replace(/\/$/, '');
  const get = async p => {
    const r = await fetch(base + p, { headers: { authorization: 'Bearer ' + a.token, accept: 'application/json' } });
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : {}; } catch (e) { j = {}; }
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Asana refused the sign-in (' + r.status + '). Check the access token.'), { status: 502, code: 'needs_reauth' });
    if (r.status === 429) throw Object.assign(new Error('Asana says too many requests. Try again in a minute.'), { status: 502, code: 'rate_limited' });
    if (!r.ok) throw Object.assign(new Error((j.errors && j.errors[0] && j.errors[0].message) || ('Asana returned ' + r.status)), { status: 502, code: 'tool_error' });
    return j;
  };
  /* follows next_page, up to max rows */
  const list = async (p, max) => { const out = []; let off = ''; for (let n = 0; n < 20 && out.length < max; n++) { const j = await get(p + (off ? (p.includes('?') ? '&' : '?') + 'offset=' + encodeURIComponent(off) : '')); out.push(...(j.data || [])); off = j.next_page && j.next_page.offset; if (!off) break; } return { rows: out.slice(0, max), more: !!off || out.length > max }; };
  return { get, list };
}
const gidOk = s => /^\d{1,24}$/.test(String(s || ''));
const need = (v, what) => { if (!gidOk(v)) throw Object.assign(new Error(what + ' is needed'), { status: 400, code: 'tool_error' }); return String(v); };
const day = s => (s ? String(s).slice(0, 10) : '');
const NAME_HINT = [[/^(done|complete[d]?|closed|shipped|released|finished|resolved)$/i, 'Done'], [/^(to ?do|backlog|new|not started|planned|up next|ideas?|triage|open)$/i, 'To Do'], [/^(doing|in progress|wip|started|working|active|in development|in dev|building)$/i, 'In Progress'], [/(review|qa|uat|testing|approval)/i, 'In Review'], [/(blocked|on hold|waiting|stuck|paused)/i, 'Blocked']];
const SUBTYPE = { default_task: 'Task', milestone: 'Milestone', approval: 'Approval' };
const FIELD_TYPE = { text: 'string', number: 'number', enum: 'option', multi_enum: 'array', date: 'date', people: 'user', formula: 'number', reference: 'string', custom_id: 'string' };
const TASK_FIELDS = ['name', 'completed', 'completed_at', 'due_on', 'start_on', 'modified_at', 'notes', 'resource_subtype', 'permalink_url', 'estimated_minutes', 'actual_time_minutes', 'assignee.name', 'assignee.email', 'tags.name', 'parent.gid', 'dependencies.gid', 'memberships.project.gid', 'memberships.section.name', 'custom_fields.gid', 'custom_fields.name', 'custom_fields.resource_subtype', 'custom_fields.display_value', 'custom_fields.number_value', 'custom_fields.text_value', 'custom_fields.date_value', 'custom_fields.enum_value.name', 'custom_fields.multi_enum_values.name', 'custom_fields.people_value.name'].join(',');

/* one custom field value as a plain value the mapping page can show and the sync can read */
function cfValue(c) {
  if (!c) return null; const t = c.resource_subtype;
  if (t === 'number' || t === 'formula') return c.number_value == null ? null : c.number_value;
  if (t === 'enum') return c.enum_value ? { name: c.enum_value.name } : null;
  if (t === 'multi_enum') return (c.multi_enum_values || []).length ? c.multi_enum_values.map(x => x.name) : null;
  if (t === 'date') return c.date_value ? day(c.date_value.date || c.date_value.date_time) : null;
  if (t === 'people') return (c.people_value || []).length ? { displayName: c.people_value[0].name } : null;
  return c.text_value || c.display_value || null;
}

const TOOLS = {
  async getAsanaWorkspaces(cfg) { const { list } = client(cfg); const r = await list('/workspaces?limit=100&opt_fields=name', 100); return { workspaces: r.rows.map(w => ({ gid: String(w.gid), name: w.name })) }; },
  async getAsanaProjects(cfg, i) {
    const { list } = client(cfg); const ws = need(i.workspaceGid, 'A workspace');
    const r = await list('/projects?workspace=' + ws + '&archived=false&limit=100&opt_fields=name,archived,color', 300);
    return { projects: r.rows.filter(p => !p.archived).map(p => ({ gid: String(p.gid), name: p.name })), more: r.more };
  },
  /* One project, read only, as Jira-shaped issues: status from the Status field or the board section, people, dates, custom fields, dependencies. */
  async getAsanaProjectData(cfg, i) {
    const { get, list } = client(cfg); const pid = need(i.projectGid, 'A project'); const max = Math.min(+i.maxTasks || 300, 500);
    const proj = (await get('/projects/' + pid + '?opt_fields=name,custom_field_settings.custom_field.gid,custom_field_settings.custom_field.name,custom_field_settings.custom_field.resource_subtype')).data || {};
    const cf = (proj.custom_field_settings || []).map(s => s.custom_field).filter(Boolean);
    const T = await list('/tasks?project=' + pid + '&limit=100&opt_fields=' + TASK_FIELDS, max);
    const tasks = T.rows;
    /* where does status come from? an enum field called Status when most tasks use it, otherwise the board section */
    const stf = cf.find(c => /^status$/i.test(c.name || '') && c.resource_subtype === 'enum');
    const stUse = stf ? tasks.filter(t => (t.custom_fields || []).some(c => c.gid === stf.gid && c.enum_value)).length : 0;
    const useField = !!stf && tasks.length > 0 && stUse / tasks.length >= 0.5;
    const secOf = t => { const m = (t.memberships || []).find(x => x.project && String(x.project.gid) === pid); return (m && m.section && m.section.name) || 'Untitled section'; };
    const statusOf = t => { if (useField) { const c = (t.custom_fields || []).find(x => x.gid === stf.gid); return (c && c.enum_value && c.enum_value.name) || 'No status'; } return secOf(t); };
    /* Asana has no status categories. A status is Done when 80% or more of its tasks are marked completed; otherwise the app suggests by the name. */
    const by = {}; tasks.forEach(t => { const n = statusOf(t), o = by[n] || (by[n] = { n: 0, c: 0 }); o.n++; if (t.completed) o.c++; });
    const doneSt = new Set(Object.keys(by).filter(n => by[n].n >= 1 && by[n].c / by[n].n >= 0.8));
    const hint = name => { for (const [re, lane] of NAME_HINT) if (re.test(name)) return lane; return ''; };
    const statuses = Object.keys(by).map(name => ({ name, cat: doneSt.has(name) ? 'done' : '', n: by[name].n, completed: by[name].c, hint: doneSt.has(name) ? '' : hint(name) }));
    if (tasks.some(t => t.completed && !doneSt.has(statusOf(t)))) { statuses.push({ name: 'Completed', cat: 'done', n: tasks.filter(t => t.completed && !doneSt.has(statusOf(t))).length, completed: tasks.filter(t => t.completed && !doneSt.has(statusOf(t))).length, hint: '', synthetic: true }); }
    /* a Priority field is Priority; the Status field is already the status */
    const prf = cf.find(c => /^priority$/i.test(c.name || '') && c.resource_subtype === 'enum');
    const cfIds = {}; cf.forEach(c => { if (stf && c.gid === stf.gid && useField) return; if (prf && c.gid === prf.gid) return; cfIds[c.gid] = c; });
    const people = {}; let anyStart = 0, anyTime = 0, anyDep = 0, anyTag = 0, anyPri = 0, anyPar = 0;
    const issues = tasks.map(t => {
      const own = t.assignee, st = statusOf(t), f = {
        summary: t.name || '', status: { name: t.completed && !doneSt.has(st) ? 'Completed' : st, statusCategory: { key: t.completed || doneSt.has(st) ? 'done' : '' } },
        issuetype: { name: t.parent ? 'Subtask' : (SUBTYPE[t.resource_subtype] || 'Task'), hierarchyLevel: 0, subtask: !!t.parent },
        assignee: own ? { displayName: own.name, emailAddress: own.email || '', accountId: String(own.gid || '') } : null,
        duedate: day(t.due_on), updated: t.modified_at || '', resolutiondate: t.completed_at || '', description: (t.notes || '').slice(0, 500), labels: (t.tags || []).map(x => x.name)
      };
      if (!t.completed && f.status.statusCategory.key === '') delete f.status.statusCategory;
      if (t.start_on) { f.start_on = day(t.start_on); anyStart++; }
      if (t.estimated_minutes || t.actual_time_minutes) { f.timetracking = { originalEstimateSeconds: (t.estimated_minutes || 0) * 60, timeSpentSeconds: (t.actual_time_minutes || 0) * 60 }; anyTime++; }
      if ((t.dependencies || []).length) { f.issuelinks = t.dependencies.map(d => ({ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: String(d.gid) } })); anyDep++; }
      if ((t.tags || []).length) anyTag++;
      if (t.parent) { f.parent = { key: String(t.parent.gid) }; anyPar++; }
      if (prf) { const c = (t.custom_fields || []).find(x => x.gid === prf.gid); if (c && c.enum_value) { f.priority = { name: c.enum_value.name }; anyPri++; } }
      (t.custom_fields || []).forEach(c => { if (!cfIds[c.gid]) return; const v = cfValue(c); if (v != null) f['customfield_' + c.gid] = v; });
      if (own && own.name) people[own.name] = { name: own.name, email: own.email || '', id: String(own.gid || '') };
      return { key: String(t.gid), url: t.permalink_url || '', fields: f };
    });
    /* the fields the mapping page can offer: Asana's own, plus this project's custom fields */
    const fields = [{ id: 'summary', name: 'Name', type: 'string' }, { id: 'status', name: stf && useField ? 'Status (field)' : 'Section', type: 'status' }, { id: 'assignee', name: 'Assignee', type: 'user' }, { id: 'duedate', name: 'Due date', type: 'date' }, { id: 'description', name: 'Description', type: 'string' }, { id: 'updated', name: 'Last modified', type: 'date' }, { id: 'resolutiondate', name: 'Completed on', type: 'date' }, { id: 'labels', name: 'Tags', type: 'array', items: 'string' }, { id: 'issuetype', name: 'Task type', type: 'issuetype' }]
      .concat(anyStart ? [{ id: 'start_on', name: 'Start date', type: 'date', native: true }] : []).concat(anyTime ? [{ id: 'timetracking', name: 'Time tracking', type: 'timetracking' }] : []).concat(anyDep ? [{ id: 'issuelinks', name: 'Dependencies', type: 'issuelinks' }] : []).concat(anyPri ? [{ id: 'priority', name: 'Priority', type: 'priority' }] : []).concat(anyPar ? [{ id: 'parent', name: 'Parent task', type: 'parent' }] : [])
      .concat(Object.values(cfIds).map(c => ({ id: 'customfield_' + c.gid, name: c.name, type: FIELD_TYPE[c.resource_subtype] || 'string', items: c.resource_subtype === 'multi_enum' ? 'option' : '', custom: true })));
    return { project: { gid: pid, name: proj.name || '' }, statusSource: useField ? 'field' : 'section', statuses, fields, people: Object.values(people), issues, more: T.more, nativeStart: anyStart > 0 };
  }
};
async function callTool(cfg, tool, input) {
  const f = TOOLS[tool]; if (!f) throw Object.assign(new Error('This build does not support the tool "' + tool + '"'), { status: 404, code: 'not_in_manifest' });
  return { payload: await f(cfg, input || {}) };
}
module.exports = { callTool, TOOLS };
