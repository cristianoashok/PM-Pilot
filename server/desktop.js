'use strict';
/* Desktop entry: the Tauri window starts this with the bundled Node and reads one line from it.
   The server listens on this computer only, on a free port, and prints  PMP_URL http://127.0.0.1:<port>
   Settings come from the environment the window passes in: PMP_DATA_DIR (where db.json lives) and
   PMP_ENV_FILE (an optional pmpilot.env with ANTHROPIC_API_KEY=... JIRA_SITE=... one per line).
   When the window closes it closes this program's input; the store is saved and the program ends. */
const fs = require('fs');
const path = require('path');
const { createServer, configFromEnv } = require('./index');

const env = Object.assign({}, process.env);
const envFile = env.PMP_ENV_FILE;
if (envFile && fs.existsSync(envFile)) fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2]; });
const root = path.join(__dirname, '..');
const cfg = configFromEnv(env, { dataDir: env.PMP_DATA_DIR || path.join(root, 'data'), appDir: path.join(root, 'app'), shimFile: path.join(root, 'shim', 'door.js'), mode: 'local', host: '127.0.0.1', seedDemo: env.PMP_NO_SEED !== '1' });
const srv = createServer(cfg);
let closing = false;
function stop() { if (closing) return; closing = true; try { srv.store.flush(); } catch (e) { /* closing anyway */ } try { srv.server.close(() => process.exit(0)); } catch (e) { process.exit(0); } setTimeout(() => process.exit(0), 1500).unref(); }
srv.server.once('error', e => { console.error('PMP_ERROR ' + (e && e.message || e)); process.exit(1); });
srv.server.listen(0, '127.0.0.1', () => {
  cfg.baseUrl = 'http://127.0.0.1:' + srv.server.address().port; cfg.secure = false;
  process.stdout.write('PMP_URL ' + cfg.baseUrl + '\n');
});
process.stdin.on('end', stop); process.stdin.on('close', stop); process.stdin.resume();
process.on('SIGTERM', stop); process.on('SIGINT', stop);
