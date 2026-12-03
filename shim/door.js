/* PM Pilot "door": gives the app the four services it expects from its host (storage, AI, Jira, file saving),
   backed by this server. To use your own backend, replace the fetch calls in this file; the app does not change. */
(function () {
  'use strict';
  var API = '/api/';
  /* The server decides who is signed in. The page is only served to a signed-in person, and /door.js carries their details,
     so the app has no sign-in screen of its own here. Roles: Admin, Project manager, Management (view only). */
  var ME = window.__PMP_ME || null;
  if (ME) {
    window.pmpMe = ME;
    window.pmpDoorOverride = {
      roles: [ME.roleLabel],
      session: function () { return { name: ME.name, email: ME.email, role: ME.roleLabel, server: true }; },
      signOut: function () { return fetch('/auth/logout', { credentials: 'same-origin', redirect: 'manual' }).catch(function () { }); }
    };
    if (!ME.canWrite) {
      document.documentElement.classList.add('pmp-viewonly');
      document.addEventListener('DOMContentLoaded', function () {
        var b = document.createElement('div'); b.id = 'pmpViewOnly'; b.setAttribute('role', 'status'); b.textContent = 'View only. Management can read every project but not change anything.';
        b.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:2147483000;background:#18181b;color:#fff;border:1px solid #3f3f46;border-radius:999px;padding:6px 14px;font:500 12px/1.4 system-ui,sans-serif;pointer-events:none;opacity:.92';
        document.documentElement.appendChild(b);
      });
    }
  }
  function err(code, message, extra) { var e = new Error(message); e.code = code; e.message = message; if (extra) Object.assign(e, extra); return e; }
  async function http(path, body, signal, more) {
    var r;
    var hd = { 'content-type': 'application/json' }; if (path.indexOf('mcp/') === 0 || path === 'approve') { try { hd['x-pmp-project'] = typeof curPid === 'function' ? curPid() : ''; } catch (e) { /* no project yet */ } }
    if (more) Object.keys(more).forEach(function (k) { hd[k] = more[k]; });
    try { r = await fetch(API + path, body === undefined ? { signal: signal } : { method: 'POST', headers: hd, body: JSON.stringify(body), signal: signal }); }
    catch (e) { if (e && e.name === 'AbortError') throw err('cancelled', 'Stopped.'); throw err('server_unavailable', 'The PM Pilot server did not answer.'); }
    var j = await r.json().catch(function () { return {}; });
    if (r.status === 401) { location.href = '/'; throw err('needs_reauth', 'Your session ended. Sign in again.'); }
    if (!r.ok) throw err(j.code || (r.status === 403 ? 'blocked_by_policy' : 'tool_error'), j.error || ('Server returned ' + r.status), { status: r.status });
    return j;
  }
  var clone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };

  /* ---- storage: the same calls as a document database ---- */
  var listeners = new Set(), lastRev = 0, timer = null;
  function snapDoc(path, r) {
    var id = path.split('/').pop(), ref = docRef(path);
    return { id: id, exists: !!r.exists, ref: ref, data: function () { return r.exists ? clone(r.data) : undefined; } };
  }
  function snapQuery(col, rows) {
    var docs = rows.map(function (x) { return snapDoc(col + '/' + x.id, { exists: true, data: x.data }); });
    return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); }, docChanges: function () { return docs.map(function (d) { return { type: 'added', doc: d }; }); } };
  }
  function watch(fetcher, cb, onErr) {
    var l = { last: null, fetcher: fetcher, cb: cb, dead: false };
    l.run = async function () { if (l.dead) return; try { var s = await fetcher(); var key = JSON.stringify(s.__k); if (key !== l.last) { l.last = key; cb(s.snap); } } catch (e) { if (onErr) onErr(e); } };
    listeners.add(l); l.run(); startPoll();
    return function () { l.dead = true; listeners.delete(l); };
  }
  function startPoll() {
    if (timer) return;
    timer = setInterval(async function () {
      if (!listeners.size || document.hidden) return;
      try { var r = await http('db/rev'); if (r.rev !== lastRev) { lastRev = r.rev; listeners.forEach(function (l) { l.run(); }); } } catch (e) { /* try again next tick */ }
    }, 2500);
  }
  function bump() { listeners.forEach(function (l) { l.run(); }); }
  /* only these two kinds of path exist on the server; anything else (before a project is chosen, for instance) is simply empty */
  function appPath(p) { return /^(projects\/[^\/]+\/.+|workspace\/.+)$/.test(String(p)); }
  function viewOnly() { if (ME && !ME.canWrite) throw err('blocked_by_policy', 'You have view-only access. Management can read every project but not change anything.'); }
  function docRef(path) {
    var self = {
      id: path.split('/').pop(), path: path,
      get: async function () { if (!appPath(path)) return snapDoc(path, { exists: false }); return snapDoc(path, await http('db/get?path=' + encodeURIComponent(path))); },
      set: async function (data) { viewOnly(); await http('db/set', { path: path, data: clone(data) }); bump(); },
      update: async function (data) { viewOnly(); await http('db/update', { path: path, data: clone(data) }); bump(); },
      delete: async function () { viewOnly(); await http('db/delete', { path: path }); bump(); },
      collection: function (n) { return colRef(path + '/' + n); },
      onSnapshot: function (cb, onErr) { return watch(async function () { var r = appPath(path) ? await http('db/get?path=' + encodeURIComponent(path)) : { exists: false }; return { __k: r, snap: snapDoc(path, r) }; }, cb, onErr); }
    };
    return self;
  }
  function colRef(col, q) {
    q = q || { where: [], orderBy: [], limit: 0 };
    var run = async function () { if (!appPath(col + '/x')) return { __k: [], snap: snapQuery(col, []) }; var r = await http('db/query', { path: col, query: q }); return { __k: r.rows, snap: snapQuery(col, r.rows) }; };
    return {
      id: col.split('/').pop(), path: col,
      doc: function (id) { return docRef(col + '/' + (id || Math.random().toString(36).slice(2) + Date.now().toString(36))); },
      add: async function (data) { viewOnly(); var r = await http('db/add', { path: col, data: clone(data) }); bump(); return docRef(col + '/' + r.id); },
      where: function (f, op, v) { return colRef(col, { where: q.where.concat([[f, op, v]]), orderBy: q.orderBy, limit: q.limit }); },
      orderBy: function (f, dir) { return colRef(col, { where: q.where, orderBy: q.orderBy.concat([[f, dir || 'asc']]), limit: q.limit }); },
      limit: function (n) { return colRef(col, { where: q.where, orderBy: q.orderBy, limit: n }); },
      get: async function () { return (await run()).snap; },
      onSnapshot: function (cb, onErr) { return watch(run, cb, onErr); }
    };
  }
  var db = { doc: docRef, collection: function (c) { return colRef(c); } };

  /* ---- AI ---- */
  async function sample(input, opts) {
    opts = opts || {}; var r = await http('ai', { input: input, modelTier: opts.modelTier }, opts.signal);
    if (typeof opts.onText === 'function') { try { opts.onText({ text: r.text, delta: r.text }); } catch (e) { /* ignore */ } }
    return { text: r.text, truncated: !!r.truncated };
  }
  sample.json = async function (input, opts) { var r = await sample(input, opts); var t = r.text.replace(/^```(?:json)?\s*|\s*```$/g, ''); try { return JSON.parse(t); } catch (e) { throw err('invalid_json', 'The AI did not return valid JSON.', { text: r.text }); } };
  sample.limits = async function () { return { images: false }; };

  /* ---- Jira and Confluence ---- */
  /* ---- approvals: a change to Jira, Confluence or email needs a one-time token from the server for exactly this payload ---- */
  var WRITE = /^(create|edit|transition|add|update|delete|send|reply|forward|label|trash|apply|remove)/i;
  function canon(v) { return v === null || typeof v !== 'object' ? JSON.stringify(v === undefined ? null : v) : Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}'; }
  function sha256(str) {
    var enc = new TextEncoder().encode(str);
    if (window.crypto && crypto.subtle) return crypto.subtle.digest('SHA-256', enc).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); });
    var K = [], i, j, p = 2; function pr(n) { for (var d = 2; d * d <= n; d++) if (n % d === 0) return 0; return 1; } function fr(x) { return (x - Math.floor(x)) * 4294967296 | 0; }
    for (i = 0; K.length < 64; p++) if (pr(p)) K.push(fr(Math.cbrt(p)));
    var H = []; for (p = 2; H.length < 8; p++) if (pr(p)) H.push(fr(Math.sqrt(p)));
    var l = enc.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n); m.set(enc); m[l] = 128; new DataView(m.buffer).setUint32(n - 4, l * 8, false); new DataView(m.buffer).setUint32(n - 8, Math.floor(l / 536870912), false);
    var w = new Int32Array(64), rr = function (x, c) { return (x >>> c) | (x << (32 - c)); };
    for (var o = 0; o < n; o += 64) { for (i = 0; i < 16; i++) w[i] = new DataView(m.buffer).getInt32(o + i * 4, false); for (i = 16; i < 64; i++) { var s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
      var a = H.slice(); for (i = 0; i < 64; i++) { var S1 = rr(a[4], 6) ^ rr(a[4], 11) ^ rr(a[4], 25), ch = (a[4] & a[5]) ^ (~a[4] & a[6]), t1 = (a[7] + S1 + ch + K[i] + w[i]) | 0, S0 = rr(a[0], 2) ^ rr(a[0], 13) ^ rr(a[0], 22), mj = (a[0] & a[1]) ^ (a[0] & a[2]) ^ (a[1] & a[2]), t2 = (S0 + mj) | 0; a = [(t1 + t2) | 0, a[0], a[1], a[2], (a[3] + t1) | 0, a[4], a[5], a[6]]; }
      for (i = 0; i < 8; i++) H[i] = (H[i] + a[i]) | 0; }
    return Promise.resolve(H.map(function (x) { return ('0000000' + (x >>> 0).toString(16)).slice(-8); }).join(''));
  }
  var hashOf = function (tool, input) { return sha256(String(tool) + '\n' + canon(input || {})); };
  /* The person must be here: a real (trusted) click or key press, recently. Clicks made by script do not count. Each approved change keeps the window open for a running batch. */
  var human = { at: 0, first: 0 };
  ['click', 'keydown', 'pointerdown'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (!e.isTrusted) return; var n = Date.now(); if (!human.first || n - human.at > 120000) human.first = n; human.at = n; }, true); });
  var present = function () { var n = Date.now(); return human.at && n - human.at < 120000 && n - human.first < 30 * 60000; };
  var pool = {};
  function takeToken(tool, input) { return hashOf(tool, input).then(function (h) { var k = tool + ':' + h, t = pool[k]; if (t && t.length) { var tk = t.shift(); return tk; } return http('approve', { items: [{ tool: tool, hash: h }] }).then(function (r) { return r.token; }); }); }
  /* approve a whole batch with one token: pmpApproveBatch([{ tool, input }, ...]) */
  window.pmpApproveBatch = function (list) {
    if (!present()) return Promise.reject(err('not_approved', "This action wasn't approved. Press the approve button and try again."));
    return Promise.all(list.map(function (x) { return hashOf(x.tool, clone(x.input || {})).then(function (h) { return { tool: x.tool, hash: h }; }); })).then(function (items) { return http('approve', { items: items }).then(function (r) { items.forEach(function (i) { (pool[i.tool + ':' + i.hash] = pool[i.tool + ':' + i.hash] || []).push(r.token); }); return items.length; }); });
  };
  var mcp = { callTool: function (server, tool, input) {
    input = clone(input || {});
    if (!WRITE.test(tool)) return http('mcp/' + encodeURIComponent(tool), input);
    if (!present()) return Promise.reject(err('not_approved', "This action wasn't approved. Press the approve button and try again."));
    return takeToken(tool, input).then(function (tk) { return http('mcp/' + encodeURIComponent(tool), input, undefined, { 'x-pmp-approval': tk }); }).then(function (r) { human.at = Date.now(); return r; });
  } };

  /* ---- saving files (the browser or the desktop app shows its own save prompt) ---- */
  var downloads = { save: async function (o) {
    var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type: o.type || 'application/octet-stream' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = o.filename || 'download'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return { saved: true };
  } };

  var services = { db: db, sample: sample, mcp: mcp, downloads: downloads };
  var me = null;
  window.pmpilot = { me: function () { return me || (me = http('me')); } };
  window.claude = { use: async function (name) { if (!services[name]) return null; try { await window.pmpilot.me(); } catch (e) { return null; } return services[name]; } };
})();
