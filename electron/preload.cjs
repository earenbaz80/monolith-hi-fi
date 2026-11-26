/**
 * Minimal, read-only bridge exposed to the renderer.
 * Keeping it tiny and explicit avoids handing Node APIs to web content.
 */
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('monolithDesktop', {
  isDesktop: true,
  platform: process.platform,
});
