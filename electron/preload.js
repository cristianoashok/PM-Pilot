'use strict';
/* The page tells the window what colours the top bar has (so the Windows buttons match Light, Dark and System) and what build this is. Nothing else crosses over. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('pmpDesktop', {
  setTitleBar: (color, symbolColor) => { if (/^#[0-9a-f]{6}$/i.test(color) && /^#[0-9a-f]{6}$/i.test(symbolColor)) ipcRenderer.send('pmp:titlebar', color, symbolColor); },
  zoom: () => ipcRenderer.sendSync('pmp:zoom'),
  drag: kind => { if (kind === 'start' || kind === 'move' || kind === 'end' || kind === 'toggle') ipcRenderer.send('pmp:drag', kind); }
});
