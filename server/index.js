'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Store } = require('./lib/store');
const { Auth, Oidc } = require('./lib/auth');
const ai = require('./lib/ai');
const jira = require('./lib/jira'); const asana = require('./lib/asana');
const pages = require('./lib/pages');

function configFromEnv(env, over) {
  env = env || process.env;
  const list = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
  const port = +env.PORT || 3000;
  return Object.assign({
    mode: env.AUTH_MODE || 'local', port, host: env.HOST || '127.0.0.1', baseUrl: (env.BASE_URL || 'http://localhost:' + port).replace(/\/$/, ''),
    dataDir: env.DATA_DIR || path.join(process.cwd(), 'data'), appDir: path.join(__dirname, '..', 'app'), shimFile: path.join(__dirname, '..', 'shim', 'door.js'),
    sessionHours: +env.SESSION_HOURS || 336, sessionSecret: env.SESSION_SECRET || '', secure: /^https:/.test(env.BASE_URL || ''),
    oidcSessionMinutes: +env.OIDC_SESSION_MINUTES || 60, connectSrc: env.PMP_CONNECT_SRC || '',
    anthropicKey: env.ANTHROPIC_API_KEY || '', anthropicBase: env.ANTHROPIC_BASE_URL || '',
    jira: { site: env.JIRA_SITE || '', email: env.JIRA_EMAIL || '', token: env.JIRA_API_TOKEN || '' },
    asana: { token: env.ASANA_TOKEN || '', base: env.ASANA_BASE || '' },
    oidc: { issuer: env.OIDC_ISSUER || '', clientId: env.OIDC_CLIENT_ID || '', clientSecret: env.OIDC_CLIENT_SECRET || '', scope: env.OIDC_SCOPE || 'openid profile email',
      roleClaim: env.OIDC_ROLE_CLAIM || 'roles', requireEmailVerified: env.OIDC_REQUIRE_EMAIL_VERIFIED !== '0', adminValues: list(env.OIDC_ADMIN_VALUES || 'admin,pm-admin'), pmValues: list(env.OIDC_PM_VALUES || 'pm,project-manager'), managementValues: list(env.OIDC_MANAGEMENT_VALUES || 'management') }
  }, over || {});
}

function createServer(cfg) {
  if (!['local', 'oidc'].includes(cfg.mode)) throw new Error('AUTH_MODE must be "local" or "oidc"');
  if (cfg.mode === 'oidc' && (!cfg.oidc.issuer || !cfg.oidc.clientId)) throw new Error('OIDC needs OIDC_ISSUER and OIDC_CLIENT_ID');
  const csp = require('./lib/csp'); const { Access, check: accessCheck, classify } = require('./lib/access'); const { Audit } = require('./lib/audit'); const { Approvals, hashOf, isWrite } = require('./lib/approvals'); const allow = require('./lib/allow');
  const store = new Store(path.join(cfg.dataDir, 'db.json'));
  const auth = new Auth(cfg); if (require('./lib/seed').seedDemo(auth, cfg)) console.log('Created the Test and demo account (sign in as testdemo). Change its password or delete it once you have your own account.');
  let oidc = null; if (cfg.mode === 'oidc') oidc = new Oidc(cfg, auth, require('jose'));
  const access = new Access(cfg.dataDir, auth);
  const approvals = new Approvals(); const audit = new Audit(cfg.dataDir, auth.secret); const auditRate = new Map();
  /* one line in the audit log. The person and the time come from here, not from the request. */
  const L = (req, user, action, x) => { try { return audit.append({ user: user && (user.sub || user.email), role: user && user.role, ip: req && req.socket && req.socket.remoteAddress, action, ...(x || {}) }); } catch (e) { console.error('audit log write failed:', e.message); return null; } };
  /* installs from before project membership: every project already in the list gets the first PM/Admin as owner */
  (() => { const l = store.get('workspace/projects'); const ids = l.exists ? (l.data.list || []).map(x => x && x.id).filter(Boolean) : []; if (!ids.length) return;
    const first = Object.entries(auth.users).filter(([, u]) => u.role === 'admin' || u.role === 'pm').sort((a, b) => String(a[1].created).localeCompare(String(b[1].created)))[0]; if (first) access.adoptExisting(ids, first[0]); })();
  const shim = () => fs.readFileSync(cfg.shimFile, 'utf8');

  const send = (res, code, body, headers) => { const h = Object.assign({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'cache-control': 'no-store' }, headers || {});
    if (typeof body === 'object' && !Buffer.isBuffer(body)) { h['content-type'] = 'application/json'; body = JSON.stringify(body); } else if (!h['content-type']) h['content-type'] = 'text/html; charset=utf-8'; if (/text\/html/.test(h['content-type']) && typeof body === 'string' && !h['content-security-policy']) h['content-security-policy'] = csp.build(body, cfg.connectSrc); res.writeHead(code, h); res.end(body); };
  const readBody = (req, max) => new Promise((ok, no) => { let n = 0; const c = []; req.on('data', d => { n += d.length; if (n > (max || 12e6)) { no(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); } else c.push(d); }); req.on('end', () => { try { ok(c.length ? JSON.parse(Buffer.concat(c).toString()) : {}); } catch (e) { no(Object.assign(new Error('Bad JSON'), { status: 400 })); } }); req.on('error', no); });
  const sameOrigin = req => { const o = req.headers.origin; return !o || o === cfg.baseUrl || o === 'http://' + req.headers.host || o === 'https://' + req.headers.host; };

  /* ---- what the app needs to know about the signed-in person ---- */
  const ROLE_LABEL = { admin: 'Admin', pm: 'Project manager', management: 'Management (view only)' };
  const me = user => { const mine = {}; access.ids().forEach(id => { const m = access.memberRole(user, id); if (m) mine[id] = m; else if (user.role === 'management') mine[id] = 'viewer'; });
    return { email: user.sub, name: user.name, role: user.role, roleLabel: ROLE_LABEL[user.role] || user.role, canWrite: auth.canWrite(user), isAdmin: auth.isAdmin(user), canManage: auth.isAdmin(user) && cfg.mode === 'local', projects: mine, ai: !!cfg.anthropicKey, jira: !!(cfg.jira.site && cfg.jira.token), asana: !!cfg.asana.token, mode: cfg.mode }; };
  const projectNames = () => { const l = store.get('workspace/projects'); const o = {}; if (l.exists) (l.data.list || []).forEach(x => { if (x && x.id) o[x.id] = x.name || x.id; }); return o; };
  const accessView = user => { const names = projectNames(), people = cfg.mode === 'local' && (auth.isAdmin(user) || user.role === 'pm') ? auth.list().map(x => ({ email: x.email, name: x.name, role: x.role })) : [];
    const list = access.ids().filter(id => auth.isAdmin(user) || access.canManage(user, id) || access.canRead(user, id)).map(id => ({ id, name: names[id] || id, ...access.get(id), canManage: access.canManage(user, id), mine: access.memberRole(user, id) }));
    return { projects: list, people, mode: cfg.mode }; };
  /* the project list ("workspace/projects") is one document in the app; each person only gets, and can only change, the part they are allowed to see */
  const projectList = {
    read(user) { const r = store.get('workspace/projects'); if (!r.exists) return r; const keep = new Set(access.visible(user)); r.data.list = (r.data.list || []).filter(x => x && keep.has(x.id)); return r; },
    write(user, data, req) {
      if (!auth.canWrite(user)) throw Object.assign(new Error('Management has view-only access'), { status: 403, code: 'blocked_by_policy' });
      if (data === null || typeof data !== 'object' || Array.isArray(data)) throw Object.assign(new Error('A document must be an object'), { status: 400 });
      const cur = store.get('workspace/projects'), old = cur.exists ? (cur.data.list || []) : [], inc = Array.isArray(data.list) ? data.list : [];
      const byId = o => Object.fromEntries(o.filter(x => x && x.id).map(x => [x.id, x])), oldM = byId(old), incM = byId(inc), out = [];
      /* a project already in the list stays unless an owner removed it; one the person cannot write keeps its stored entry */
      old.forEach(x => { if (!x || !x.id) return; if (incM[x.id]) { out.push(access.canWrite(user, x.id) ? incM[x.id] : x); } else if (access.canManage(user, x.id) && access.canRead(user, x.id)) { access.remove(x.id); store.deletePrefix('projects/' + x.id, 'activity'); L(req, user, 'project.delete', { kind: 'project', project: x.id, target: x.name || x.id, detail: 'project data removed; its activity log is kept' }); } else out.push(x); });
      inc.forEach(x => { if (!x || !x.id || oldM[x.id]) return; if (!access.has(x.id)) { if (store.hasPrefix('projects/' + x.id) && !access.canWrite(user, x.id)) return; access.register(x.id, user.sub); L(req, user, 'project.create', { kind: 'project', project: x.id, target: x.name || x.id }); } if (access.canWrite(user, x.id)) out.push(x); });
      L(req, user, 'db.set', { kind: 'write', target: 'workspace/projects', detail: out.length + ' projects' });
      return store.set('workspace/projects', { ...data, list: out });
    }
  };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    try {
      /* ---- sign-in routes (no session needed) ---- */
      if (p === '/auth/login' && cfg.mode === 'oidc') {
        const silent = u.searchParams.get('silent') === '1' || (auth.cookieValue(req, 'pmp_sso') === '1' && u.searchParams.get('silent') !== '0');
        const l = await oidc.loginUrl(silent); return send(res, 302, '', { location: l.url, 'set-cookie': auth.cookie(l.pending, false, 'pmp_oidc', 600) });
      }
      if (p === '/auth/callback' && cfg.mode === 'oidc') {
        const err = u.searchParams.get('error'), pend = auth.unsigned(auth.cookieValue(req, 'pmp_oidc'));
        if (err) { if (pend && pend.silent && /^(login_required|interaction_required|consent_required|account_selection_required)$/.test(err)) return send(res, 302, '', { location: '/auth/login?silent=0', 'set-cookie': auth.cookie('', true, 'pmp_oidc') }); return send(res, 400, pages.noAccess('', 'The identity provider returned: ' + err), { 'set-cookie': auth.cookie('', true, 'pmp_oidc') }); }
        let who; try { who = await oidc.callback(u.searchParams.get('code'), u.searchParams.get('state'), auth.cookieValue(req, 'pmp_oidc')); } catch (e) { L(req, null, 'auth.login_failed', { kind: 'auth', ok: false, detail: 'sign-in: ' + e.message }); throw e; }
        const clear = auth.cookie('', true, 'pmp_oidc');
        if (who.role === 'none') { L(req, who, 'auth.login_refused', { kind: 'auth', ok: false, detail: 'no role for this person' }); return send(res, 403, pages.noAccess(who.name), { 'set-cookie': clear }); }
        L(req, who, 'auth.login', { kind: 'auth', detail: 'company sign-in' });
        return send(res, 302, '', { location: '/', 'set-cookie': [clear, auth.cookie(auth.sign(who)), auth.cookie('1', false, 'pmp_sso', 30 * 86400)] });
      }
      if (p === '/auth/setup' && req.method === 'POST' && cfg.mode === 'local') {
        if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' });
        if (!auth.needsSetup()) return send(res, 403, { error: 'Already set up' }); const b = await readBody(req);
        const email = auth.addUser(b.email, b.name, b.password, 'admin'); L(req, { sub: email, role: 'admin' }, 'auth.setup', { kind: 'auth', detail: 'first account created' }); return send(res, 200, { ok: true }, { 'set-cookie': auth.cookie(auth.sign({ sub: email, name: b.name || email, role: 'admin' })) });
      }
      if (p === '/auth/login' && req.method === 'POST' && cfg.mode === 'local') {
        if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' }); const b = await readBody(req); let who; try { who = auth.login(b.email, b.password); } catch (e) { L(req, { sub: String(b.email || '').trim().toLowerCase() }, 'auth.login_failed', { kind: 'auth', ok: false, detail: e.message }); throw e; }
        if (who.role === 'none') { L(req, who, 'auth.login_refused', { kind: 'auth', ok: false, detail: 'account has no access' }); return send(res, 403, { error: 'Your account does not have access. Ask an Admin.' }); }
        L(req, who, 'auth.login', { kind: 'auth' }); return send(res, 200, { ok: true }, { 'set-cookie': auth.cookie(auth.sign(who)) });
      }
      if (p === '/auth/logout') { const lu = auth.userFromReq(req); if (lu) L(req, lu, 'auth.logout', { kind: 'auth' }); } if (p === '/auth/logout') return send(res, 302, '', { location: '/', 'set-cookie': [auth.cookie('', true), auth.cookie('', true, 'pmp_sso')] });
      if (p === '/healthz') return send(res, 200, { ok: true });

      const user = auth.userFromReq(req);

      /* ---- API ---- */
      if (p.startsWith('/api/')) {
        if (!user) return send(res, 401, { error: 'Sign in first' });
        if (!auth.canRead(user)) return send(res, 403, { error: 'Only project managers and management can use PM Pilot' });
        if (req.method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'Bad origin' });
        if (p === '/api/me') return send(res, 200, me(user));
        if (p === '/api/db/rev') return send(res, 200, { rev: store.rev });
        if (p.startsWith('/api/db/')) {
          const op = p.slice(8), isWrite = ['set', 'update', 'add', 'delete'].includes(op);
          const b = req.method === 'POST' ? await readBody(req) : {};
          const dp = u.searchParams.get('path') || b.path;
          if (!['get', 'set', 'update', 'add', 'delete', 'query'].includes(op)) return send(res, 404, { error: 'Unknown db call' });
          Store.clean(dp); /* rejects empty paths and . / .. before anything else looks at it */
          const cls = classify(dp);
          /* a brand-new project: the first PM to write into an unused project id becomes its owner */
          if (isWrite && cls.kind === 'project' && !access.has(cls.pid) && auth.canWrite(user) && !store.hasPrefix('projects/' + cls.pid)) access.register(cls.pid, user.sub);
          const where = cls.kind === 'project' ? cls.pid : '', tgt = String(dp).replace(/^projects\/[^/]+\//, '');
          const no = accessCheck(access, auth, user, op, dp, isWrite); if (no) { if (cls.kind === 'project' || cls.kind === 'company' || isWrite) L(req, user, 'denied.db.' + op, { kind: 'denied', ok: false, project: where, target: tgt, detail: no.error }); return send(res, no.status, { error: no.error, code: no.code }); }
          const wrote = (out, bytes) => { L(req, user, 'db.' + op, { kind: 'write', project: where, target: tgt, detail: bytes ? bytes + ' bytes' : '' }); return send(res, 200, out); };
          const size = o => { try { return JSON.stringify(o).length; } catch (e) { return 0; } };
          if (cls.kind === 'list') {
            if (op === 'get') return send(res, 200, projectList.read(user));
            if (op === 'set') return send(res, 200, projectList.write(user, b.data, req));
            return send(res, 403, { error: 'The project list can only be read or saved as a whole' });
          }
          if (op === 'get') return send(res, 200, store.get(dp));
          if (op === 'set') return wrote(store.set(dp, b.data), size(b.data));
          if (op === 'update') return wrote(store.update(dp, b.data), size(b.data));
          if (op === 'add') return wrote(store.add(dp, b.data), size(b.data));
          if (op === 'delete') return wrote(store.delete(dp));
          if (op === 'query') return send(res, 200, { rows: store.query(dp, b.query) });
        }
        /* who is on which project */
        if (p === '/api/access' && req.method === 'GET') return send(res, 200, accessView(user));
        if (p === '/api/access' && req.method === 'POST') {
          if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' }); const b = await readBody(req);
          if (b.action !== 'members' || !b.pid) return send(res, 400, { error: 'Unknown action' });
          if (!access.canManage(user, String(b.pid))) return send(res, 403, { error: 'Only the project owner or an Admin can change who is on a project', code: 'blocked_by_policy' });
          const before = access.get(String(b.pid)); if (!before) return send(res, 404, { error: 'No such project' });
          /* an owner cannot lock themselves out by accident: an Admin may do anything, an owner keeps at least one owner (checked in setMembers) */
          const after = access.setMembers(String(b.pid), { owners: b.owners, pms: b.pms, viewers: b.viewers }); L(req, user, 'access.members', { kind: 'access', project: String(b.pid), target: (projectNames()[b.pid] || b.pid), detail: 'owners: ' + after.owners.join(', ') + ' | PMs: ' + after.pms.join(', ') + ' | viewers: ' + after.viewers.join(', ') }); return send(res, 200, accessView(user));
        }
        /* the app asks for a one-time approval token when the PM presses approve, publish or push */
        if (p === '/api/approve' && req.method === 'POST') {
          if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' }); if (!auth.canWrite(user)) return send(res, 403, { error: 'Management has view-only access', code: 'blocked_by_policy' });
          const b = await readBody(req, 200e3); const hp = String(req.headers['x-pmp-project'] || '').slice(0, 80);
          try { const r = approvals.issue(user, Array.isArray(b.items) ? b.items : []); L(req, user, 'approval.issued', { kind: 'approval', project: hp && access.canRead(user, hp) ? hp : '', detail: r.items + ' item(s): ' + [...new Set(b.items.map(i => i.tool))].join(', ').slice(0, 200) }); return send(res, 200, r); }
          catch (e) { return send(res, e.status || 400, { error: e.message }); }
        }
        if (p === '/api/ai' && req.method === 'POST') { try { return send(res, 200, await ai.sample(cfg, await readBody(req))); } catch (e) { return send(res, e.status || 500, { error: e.message, code: e.code }); } }
        if (p.startsWith('/api/mcp/') && req.method === 'POST') {
          const tool = decodeURIComponent(p.slice(9)); const writes = isWrite(tool); const hp = String(req.headers['x-pmp-project'] || '').slice(0, 80); const proj = hp && access.canRead(user, hp) ? hp : '';
          const input = await readBody(req); const tgt = input.issueIdOrKey || input.pageId || input.projectKey || input.projectGid || input.workspaceGid || input.spaceId || (input.jql ? 'search' : '') || '';
          if (writes && !auth.canWrite(user)) { L(req, user, 'denied.jira.' + tool, { kind: 'denied', ok: false, project: proj, target: tgt, detail: 'view-only role' }); return send(res, 403, { error: 'Management has view-only access', code: 'blocked_by_policy' }); }
          if (writes) {
            const why = allow.check(tool, input, store, proj); const fail = (code, msg, st) => { L(req, user, 'denied.jira.' + tool, { kind: 'denied', ok: false, project: proj, target: tgt, detail: msg }); return send(res, st, { error: msg, code }); };
            if (why) return fail('not_allowed', why, 403);
            if (!approvals.consume(user, req.headers['x-pmp-approval'], tool, hashOf(tool, input))) return fail('not_approved', "This action wasn't approved. Press the approve button in PM Pilot and try again.", 403);
          }
          const isAsana = /^getAsana/.test(tool); const ns = isAsana ? 'asana.' : (/Confluence/.test(tool) ? 'confluence.' : 'jira.');
          try { const out = await (isAsana ? asana : jira).callTool(cfg, tool, input); L(req, user, ns + tool, { kind: writes ? 'write' : 'read', project: proj, target: tgt }); return send(res, 200, out); }
          catch (e) { L(req, user, ns + tool, { kind: writes ? 'write' : 'read', ok: false, project: proj, target: tgt, detail: e.message }); return send(res, e.status || 500, { error: e.message, code: e.code || 'tool_error' }); }
        }
        /* events from the browser: the server adds who and when, so a person cannot sign someone else's name or backdate a line */
        if (p === '/api/audit' && req.method === 'POST') {
          if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' }); const b = await readBody(req, 20e3);
          const t = auditRate.get(user.sub) || { n: 0, at: Date.now() }; if (Date.now() - t.at > 60e3) { t.n = 0; t.at = Date.now(); } if (++t.n > 240) return send(res, 429, { error: 'Too many events. Slow down.' }); auditRate.set(user.sub, t);
          const pid = String(b.project || '').slice(0, 80); if (pid && !access.canRead(user, pid)) return send(res, 403, { error: 'You are not on this project', code: 'not_a_member' });
          const kind = /^(jira|charter|closure|team|risk|file|settings|project|ai|email|confluence)$/.test(b.kind) ? b.kind : 'client'; const action = String(b.action || '').slice(0, 200), detail = String(b.detail || '').slice(0, 400);
          if (!action) return send(res, 400, { error: 'An event needs an action' });
          const rec = L(req, user, 'client.' + (b.event ? String(b.event).replace(/[^a-z0-9_.-]/gi, '').slice(0, 40) : kind), { kind, project: pid, target: String(b.target || '').slice(0, 240), detail: action + (detail ? ' - ' + detail : ''), ok: b.ok !== false });
          /* the project's own activity list (what Project settings shows) is written here too */
          let id = ''; if (pid && b.activity !== false && access.canWrite(user, pid)) { id = store.add('projects/' + pid + '/activity', { at: rec.at, who: user.name || user.sub, by: user.sub, action: action.slice(0, 200), detail: detail.slice(0, 400), kind, via: 'server' }).id; }
          return send(res, 200, { ok: true, id, at: rec.at, who: user.name || user.sub });
        }
        /* only an Admin reads, filters, verifies and exports the audit log */
        if (p === '/api/audit' && req.method === 'GET') {
          if (!auth.isAdmin(user)) return send(res, 403, { error: 'Only an Admin can read the audit log', code: 'blocked_by_policy' });
          const f = Object.fromEntries(u.searchParams); const rows = audit.read(f); const fmt = f.format;
          L(req, user, fmt ? 'audit.export' : 'audit.view', { kind: 'audit', detail: (fmt || 'screen') + ', ' + rows.length + ' lines' });
          if (fmt === 'csv') return send(res, 200, Audit.csv(rows), { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="pm-pilot-audit.csv"' });
          if (fmt === 'json') return send(res, 200, JSON.stringify(rows, null, 1), { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="pm-pilot-audit.json"' });
          return send(res, 200, { rows, integrity: audit.verify() });
        }
        if (p === '/api/users' && auth.isAdmin(user) && cfg.mode === 'local') {
          if (req.method === 'GET') return send(res, 200, { users: auth.list() }); if (!sameOrigin(req)) return send(res, 403, { error: 'Bad origin' }); const b = await readBody(req);
          if (b.action === 'add') auth.addUser(b.email, b.name, b.password, b.role); else if (b.action === 'role') auth.setRole(b.email, b.role); else if (b.action === 'password') auth.setPassword(b.email, b.password); else if (b.action === 'remove') auth.removeUser(b.email); else return send(res, 400, { error: 'Unknown action' });
          L(req, user, 'user.' + b.action, { kind: 'access', target: String(b.email || ''), detail: b.action === 'password' ? '' : (b.role ? 'role: ' + b.role : '') });
          return send(res, 200, { users: auth.list() });
        }
        return send(res, 404, { error: 'Not found' });
      }

      /* ---- the app ---- */
      if (!user || !auth.canRead(user)) {
        if (cfg.mode === 'oidc') return send(res, 302, '', { location: '/auth/login' });
        if (user && !auth.canRead(user)) return send(res, 403, pages.noAccess(user.name));
        if (auth.needsSetup()) return send(res, 200, pages.setup());
        { const lf = path.join(cfg.appDir, 'login.html'); if (fs.existsSync(lf)) { const lp = fs.readFileSync(lf, 'utf8'); return send(res, 200, lp, { 'content-security-policy': csp.build(lp, cfg.connectSrc) }); } }
        return send(res, 200, pages.login());
      }
      if (p === '/door.js') return send(res, 200, 'window.__PMP_ME=' + JSON.stringify(me(user)).replace(/</g, '\\u003c') + ';\n' + shim(), { 'content-type': 'text/javascript; charset=utf-8' });
      if (p === '/' || p === '/index.html') {
        const html = fs.readFileSync(path.join(cfg.appDir, 'index.html'), 'utf8'); const tag = '<script src="/door.js"></script>';
        const i = html.search(/<script/i); const page = i < 0 ? html + tag : html.slice(0, i) + tag + html.slice(i);
        return send(res, 200, page, { 'content-security-policy': csp.build(page, cfg.connectSrc) });
      }
      if (p === '/users' && auth.isAdmin(user) && cfg.mode === 'local') return send(res, 200, pages.users());
      if (p === '/audit' && auth.isAdmin(user)) return send(res, 200, pages.audit());
      const file = path.normalize(path.join(cfg.appDir, p)); if (!file.startsWith(cfg.appDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', { 'content-type': 'text/plain' });
      const ext = path.extname(file).toLowerCase(), types = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mjs': 'text/javascript', '.map': 'application/json', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8' };
      return send(res, 200, fs.readFileSync(file), { 'content-type': types[ext] || 'application/octet-stream' });
    } catch (e) {
      return send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on the server' }); /* details stay in the server log */
    }
  });
  server.on('close', () => store.flush());
  return { server, store, auth, access, audit, cfg };
}

if (require.main === module) {
  try { fs.readFileSync('.env', 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2]; }); } catch (e) { /* no .env file */ }
  const cfg = configFromEnv(); cfg.seedDemo = process.env.PMP_NO_SEED !== '1';
  const { server } = createServer(cfg);
  server.listen(cfg.port, cfg.host, () => console.log(`PM Pilot on ${cfg.baseUrl} (sign-in: ${cfg.mode}, AI: ${cfg.anthropicKey ? 'on' : 'off'}, Jira: ${cfg.jira.token ? 'on' : 'off'}, Asana: ${cfg.asana.token ? 'on' : 'off'})`));
  process.on('SIGTERM', () => server.close(() => process.exit(0))); process.on('SIGINT', () => server.close(() => process.exit(0)));
}
module.exports = { createServer, configFromEnv };
