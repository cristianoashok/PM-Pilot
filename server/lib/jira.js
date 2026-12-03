'use strict';
/* Jira and Confluence Cloud through their REST APIs, answering the same tool calls the app makes.
   Nothing here writes unless the PM approved it in the app first; the app decides, this only carries it out. */
function client(cfg) {
  if (!cfg.jira || !cfg.jira.site || !cfg.jira.email || !cfg.jira.token) throw Object.assign(new Error('Jira is not connected: set JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN on the server.'), { status: 503, code: 'server_not_connected' });
  const base = cfg.jira.site.replace(/\/$/, ''), auth = 'Basic ' + Buffer.from(cfg.jira.email + ':' + cfg.jira.token).toString('base64');
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { authorization: auth, accept: 'application/json', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : {}; } catch (e) { j = { raw: t }; }
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Jira refused the sign-in (' + r.status + '). Check the email and API token.'), { status: 502, code: 'needs_reauth' });
    if (!r.ok) throw Object.assign(new Error((j && (j.errorMessages || []).join(' ')) || (j && j.message) || ('Jira returned ' + r.status)), { status: 502, code: 'tool_error' });
    return j;
  };
  return { base, call };
}
const lines = s => String(s == null ? '' : s);

const TOOLS = {
  async getAccessibleAtlassianResources(cfg) { const { base } = client(cfg); return [{ id: 'site', url: base, name: base.replace(/^https?:\/\//, ''), scopes: [] }]; },
  async getVisibleJiraProjects(cfg, i) { const { call } = client(cfg); const r = await call('GET', '/rest/api/2/project/search?maxResults=' + (i.maxResults || 50)); return { values: r.values || [] }; },
  async searchJiraIssuesUsingJql(cfg, i) {
    const { call } = client(cfg); const body = { jql: i.jql, maxResults: i.maxResults || 50, fields: i.fields || ['summary', 'status'] }; if (i.nextPageToken) body.nextPageToken = i.nextPageToken;
    const r = await call('POST', '/rest/api/3/search/jql', body); return { issues: r.issues || [], isLast: r.isLast !== false && !r.nextPageToken, nextPageToken: r.nextPageToken || null };
  },
  /* read-only: the sprints on the boards of a project, so the app never has to write to Jira to find a sprint id */
  async getJiraBoardSprints(cfg, i) {
    const { call } = client(cfg); const key = String(i.projectKey || ''); if (!/^[A-Za-z][A-Za-z0-9_]{1,19}$/.test(key)) throw Object.assign(new Error('A project key is needed'), { status: 400, code: 'tool_error' });
    const boards = (await call('GET', '/rest/agile/1.0/board?projectKeyOrId=' + encodeURIComponent(key) + '&maxResults=20')).values || []; const out = [], seen = new Set();
    for (const b of boards.slice(0, 5)) { if (b.type === 'kanban') continue; let start = 0; for (let n = 0; n < 5; n++) { const r = await call('GET', '/rest/agile/1.0/board/' + b.id + '/sprint?state=active,future,closed&maxResults=50&startAt=' + start); (r.values || []).forEach(s => { if (!seen.has(s.id)) { seen.add(s.id); out.push({ id: s.id, name: s.name, state: s.state, boardId: b.id }); } }); if (r.isLast !== false || !(r.values || []).length) break; start += (r.values || []).length; } }
    return { sprints: out };
  },
  /* read-only: the board's own estimation field (story points), so mapping can use Jira's definition */
  async getJiraBoardConfig(cfg, i) {
    const { call } = client(cfg); const key = String(i.projectKey || ''); if (!/^[A-Za-z][A-Za-z0-9_]{1,19}$/.test(key)) throw Object.assign(new Error('A project key is needed'), { status: 400, code: 'tool_error' });
    const boards = (await call('GET', '/rest/agile/1.0/board?projectKeyOrId=' + encodeURIComponent(key) + '&maxResults=5')).values || [];
    for (const b of boards) { try { const c = await call('GET', '/rest/agile/1.0/board/' + b.id + '/configuration'); const f = c && c.estimation && c.estimation.field; if (f && f.fieldId) return { boardId: b.id, estimationField: f.fieldId }; } catch (e) { /* try the next board */ } }
    return { estimationField: '' };
  },
  async getTransitionsForJiraIssue(cfg, i) { const { call } = client(cfg); const r = await call('GET', '/rest/api/2/issue/' + encodeURIComponent(i.issueIdOrKey) + '/transitions'); return { transitions: r.transitions || [] }; },
  async transitionJiraIssue(cfg, i) { const { call } = client(cfg); await call('POST', '/rest/api/2/issue/' + encodeURIComponent(i.issueIdOrKey) + '/transitions', { transition: i.transition }); return { ok: true }; },
  async addCommentToJiraIssue(cfg, i) { const { call } = client(cfg); const r = await call('POST', '/rest/api/2/issue/' + encodeURIComponent(i.issueIdOrKey) + '/comment', { body: lines(i.commentBody) }); return { id: r.id }; },
  async editJiraIssue(cfg, i) { const { call } = client(cfg); await call('PUT', '/rest/api/2/issue/' + encodeURIComponent(i.issueIdOrKey), { fields: i.fields || {} }); return { ok: true }; },
  async createJiraIssue(cfg, i) {
    const { call } = client(cfg); const f = { project: { key: i.projectKey }, issuetype: { name: i.issueTypeName }, summary: i.summary, ...(i.description ? { description: lines(i.description) } : {}), ...(i.additional_fields || {}) };
    if (i.parent) f.parent = { key: i.parent }; const r = await call('POST', '/rest/api/2/issue', { fields: f });
    if (i.transition && i.transition.id) { try { await call('POST', '/rest/api/2/issue/' + r.key + '/transitions', { transition: i.transition }); } catch (e) { /* the issue exists; the app shows it as created */ } }
    return { key: r.key, id: r.id };
  },
  async getConfluenceSpaces(cfg, i) { const { call } = client(cfg); const r = await call('GET', '/wiki/api/v2/spaces?limit=' + (i.limit || 100) + '&status=' + (i.status || 'current')); return { results: r.results || [] }; },
  async createConfluencePage(cfg, i) { const { call } = client(cfg); const r = await call('POST', '/wiki/api/v2/pages', { spaceId: i.spaceId, status: 'current', title: i.title, ...(i.parentId ? { parentId: i.parentId } : {}), body: { representation: 'storage', value: i.body } }); return { id: r.id, title: r.title, _links: r._links }; },
  async updateConfluencePage(cfg, i) {
    const { call } = client(cfg); const cur = await call('GET', '/wiki/api/v2/pages/' + encodeURIComponent(i.pageId));
    const r = await call('PUT', '/wiki/api/v2/pages/' + encodeURIComponent(i.pageId), { id: i.pageId, status: 'current', title: i.title || cur.title, body: { representation: 'storage', value: i.body }, version: { number: ((cur.version && cur.version.number) || 1) + 1, message: i.versionMessage || '' } }); return { id: r.id, title: r.title };
  }
};
async function callTool(cfg, tool, input) {
  const f = TOOLS[tool]; if (!f) throw Object.assign(new Error('This build does not support the tool "' + tool + '"'), { status: 404, code: 'not_in_manifest' });
  return { payload: await f(cfg, input || {}) };
}
module.exports = { callTool, TOOLS };
