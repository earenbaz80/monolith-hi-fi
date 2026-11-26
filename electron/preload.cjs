/**
 * Minimal, explicit bridge exposed to the renderer.
 * Keeping it tiny avoids handing Node APIs to web content.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('monolithDesktop', {
  isDesktop: true,
  platform: process.platform,
  // Fire-and-forget: the main process only needs the on/off edges to hold or
  // release its power-save blocker while audio plays.
  setPlaybackActive: (active) => ipcRenderer.send('monolith:playback-state', Boolean(active)),
});
