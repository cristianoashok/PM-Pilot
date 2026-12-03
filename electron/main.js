'use strict';
/* Desktop app: starts the PM Pilot server inside the app (bound to this computer only) and opens it in a window.
   Sign-in mode: local accounts by default. To use your company sign-in or a shared server instead, set PMP_REMOTE_URL. */
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');

/* the window must never be treated as hidden: Windows can wrongly report it as covered, and then Chromium slows its timers to
   once a minute, so screens update minutes late (blank Home, clicks that act minutes later, animations stuck on screen) */
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
let win = null, running = null;
const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

async function start() {
  const remote = process.env.PMP_REMOTE_URL || readSettings().remoteUrl;
  if (remote) return { url: remote.replace(/\/$/, '') };
  const { createServer, configFromEnv } = require('../server/index');
  const dataDir = path.join(app.getPath('userData'), 'data');
  const envFile = path.join(app.getPath('userData'), 'pmpilot.env'); /* optional: ANTHROPIC_API_KEY=... JIRA_SITE=... one per line */
  const env = Object.assign({}, process.env);
  if (fs.existsSync(envFile)) fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2]; });
  const cfg = configFromEnv(env, { dataDir, appDir: path.join(__dirname, '..', 'app'), shimFile: path.join(__dirname, '..', 'shim', 'door.js'), mode: 'local', host: '127.0.0.1', seedDemo: env.PMP_NO_SEED !== '1' });
  const srv = createServer(cfg);
  await new Promise((ok, no) => { srv.server.once('error', no); srv.server.listen(0, '127.0.0.1', ok); });
  cfg.baseUrl = 'http://127.0.0.1:' + srv.server.address().port; cfg.secure = false; running = srv;
  return { url: cfg.baseUrl };
}
/* zoom: every window opens at 0.9 (the size the page had in the browser); Ctrl + and Ctrl - move from there, Ctrl 0 goes back to 0.9, and the last choice is remembered */
const ZOOM_DEFAULT = 0.9, ZOOM_MIN = 0.5, ZOOM_MAX = 2, BAR = 40;
function saveSettings(patch) { try { fs.writeFileSync(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify(Object.assign(readSettings(), patch))); } catch (e) { /* not saved */ } }
function zoomNow() { const z = Number(readSettings().zoom); return z >= ZOOM_MIN && z <= ZOOM_MAX ? z : ZOOM_DEFAULT; }
function applyZoom(w, z) { if (!w || w.isDestroyed()) return; z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100)); w.webContents.setZoomFactor(z); saveSettings({ zoom: z }); fitOverlay(w, z); }
let overlayColors = { color: '#111113', symbolColor: '#8b8b94' };
/* the Windows buttons sit in the 40px app bar, which is 40 page pixels and so 40 x zoom screen pixels */
function fitOverlay(w, z) { if (!w || w.isDestroyed() || process.platform === 'darwin' || typeof w.setTitleBarOverlay !== 'function') return; try { w.setTitleBarOverlay({ color: overlayColors.color, symbolColor: overlayColors.symbolColor, height: Math.round(BAR * (z || zoomNow())) }); } catch (e) { /* no overlay on this platform */ } }
function readSettings() { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')); } catch (e) { return {}; } }

async function open() {
  let target; try { target = await start(); } catch (e) { dialog.showErrorBox('PM Pilot could not start', String(e && e.message || e)); return app.quit(); }
  const origin = new URL(target.url).origin;
  win = new BrowserWindow({ width: 1366, height: 860, minWidth: 900, minHeight: 600, show: false, title: 'PM Pilot', backgroundColor: '#111113', autoHideMenuBar: true, ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : { titleBarStyle: 'hidden', titleBarOverlay: { color: overlayColors.color, symbolColor: overlayColors.symbolColor, height: Math.round(BAR * zoomNow()) } }), webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, 'preload.js') } });
  const reZoom = () => applyZoom(win, zoomNow()); win.webContents.on('did-finish-load', reZoom); win.webContents.on('did-navigate', reZoom); win.webContents.on('did-navigate-in-page', reZoom); win.once('ready-to-show', reZoom);
  ipcMain.on('pmp:titlebar', (e, color, symbolColor) => { if (!win || e.sender !== win.webContents) return; overlayColors = { color, symbolColor }; fitOverlay(win, zoomNow()); });
  ipcMain.on('pmp:zoom', e => { e.returnValue = zoomNow(); });
  /* moving the window by its top bar: done here from the real cursor position, because the CSS drag area is measured wrongly under the page zoom and swallowed clicks on the sidebar */
  let dragFrom = null;
  ipcMain.on('pmp:drag', (e, kind) => { if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
    if (kind === 'start') { if (win.isMaximized() || win.isFullScreen()) { dragFrom = null; return; } const c = screen.getCursorScreenPoint(), b = win.getPosition(); dragFrom = { cx: c.x, cy: c.y, wx: b[0], wy: b[1] }; }
    else if (kind === 'move') { if (!dragFrom) return; const c = screen.getCursorScreenPoint(); win.setPosition(Math.round(dragFrom.wx + c.x - dragFrom.cx), Math.round(dragFrom.wy + c.y - dragFrom.cy)); }
    else if (kind === 'end') { dragFrom = null; }
    else if (kind === 'toggle') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } });
  win.once('ready-to-show', () => win.show());
  /* links to other sites open in the normal browser; the app window never leaves PM Pilot */
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) { if (new URL(url).origin !== origin) shell.openExternal(url); else win.loadURL(url); } return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.webContents.session.on('will-download', (e, item) => { /* Electron shows its own Save dialog */ });
  /* no menu bar: the window is the app. The few shortcuts people expect still work. */
  Menu.setApplicationMenu(null); try { win.setMenuBarVisibility(false); win.removeMenu(); } catch (e) { /* mac has no per-window menu */ }
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return; const k = String(i.key || '').toLowerCase(), c = i.control || i.meta, wc = win.webContents;
    if (k === 'f11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (c && k === 'r' || k === 'f5') { wc.reload(); e.preventDefault(); }
    else if (c && (k === '=' || k === '+')) { applyZoom(win, zoomNow() + 0.1); e.preventDefault(); }
    else if (c && (k === '-' || k === '_')) { applyZoom(win, zoomNow() - 0.1); e.preventDefault(); }
    else if (c && k === '0') { applyZoom(win, ZOOM_DEFAULT); e.preventDefault(); }
  });
  win.loadURL(target.url + '/');
  win.on('closed', () => { win = null; });
}
app.whenReady().then(open);
app.on('window-all-closed', () => { if (running) { try { running.store.flush(); running.server.close(); } catch (e) { /* closing anyway */ } } app.quit(); });
