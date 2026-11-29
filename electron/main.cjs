/**
 * Electron main process for the desktop build (Windows, Linux, macOS).
 *
 * The renderer is the exact same Vite bundle used by the web app. It is served
 * through a privileged `app://` scheme instead of `file://` so that absolute
 * asset URLs, module scripts and fetch() keep working unchanged.
 */
const {
  app,
  BrowserWindow,
  ipcMain,
  net,
  powerSaveBlocker,
  protocol,
  session,
  shell,
} = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isExternalizableUrl } = require('./externalUrl.cjs');

const DIST_DIR = path.join(__dirname, '..', 'dist');
const APP_ORIGIN = 'app://monolith';

// Must be set before the app is ready, and lets the player start a track the
// user picked from the library without an extra gesture.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

/** Resolves a request path to a file inside dist, rejecting traversal. */
function resolveAssetPath(requestUrl) {
  const { pathname } = new URL(requestUrl);
  const relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  const resolved = path.normalize(path.join(DIST_DIR, relative));
  if (!resolved.startsWith(DIST_DIR + path.sep) && resolved !== DIST_DIR) {
    return null;
  }
  return resolved;
}

function registerProtocol() {
  protocol.handle('app', async (request) => {
    const filePath = resolveAssetPath(request.url);
    if (!filePath) {
      return new Response('Forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

// --- Playback power management -------------------------------------------------
// The renderer reports whether audio is playing. `prevent-app-suspension` keeps
// the OS from throttling or suspending the app while a track runs, and is
// released as soon as playback stops so idle behaviour stays untouched.
let playbackBlockerId = null;

function setPlaybackActive(active) {
  if (active) {
    if (playbackBlockerId === null || !powerSaveBlocker.isStarted(playbackBlockerId)) {
      playbackBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
    return;
  }
  if (playbackBlockerId !== null) {
    if (powerSaveBlocker.isStarted(playbackBlockerId)) {
      powerSaveBlocker.stop(playbackBlockerId);
    }
    playbackBlockerId = null;
  }
}

ipcMain.on('monolith:playback-state', (_event, active) => {
  setPlaybackActive(Boolean(active));
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 390,
    minHeight: 640,
    backgroundColor: '#0B0C0F',
    title: 'Monolith Hi-Fi',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
      // Chromium throttles timers and rAF in unfocused/occluded windows, which
      // would stall the synth scheduler and the meters. It is a per-window
      // flag, so it cannot be toggled with playback; the OS-level suspension is
      // what the power-save blocker above gates per track.
      backgroundThrottling: false,
    },
  });

  // Never leave a blocker behind if the window goes away mid-track.
  win.on('closed', () => {
    setPlaybackActive(false);
  });

  // Never allow the renderer to navigate away from the packaged app. A web
  // address or an app deep link (the held Lyrics key opens one) leaves for the
  // system instead; anything else is simply dropped.
  const openOutside = (url) => {
    if (!isExternalizableUrl(url)) return false;
    void shell.openExternal(url);
    return true;
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN)) {
      event.preventDefault();
      openOutside(url);
    }
  });

  void win.loadURL(`${APP_ORIGIN}/index.html`);
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media' || permission === 'fullscreen');
  });

  registerProtocol();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  setPlaybackActive(false);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
