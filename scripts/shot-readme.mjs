#!/usr/bin/env node
/**
 * Regenerates the screenshot the README opens with: 1280x800 at device scale 1,
 * taken from the running dev server over the Chrome DevTools Protocol.
 *
 * The capture used to live in a throwaway script in /tmp, so every time the dock
 * or the deck changed the shot could only be redone from memory: the viewport,
 * the scale and the wait for fonts and images were the numbers someone recalled.
 * Here they are fixed, and `npm run shot:readme` writes the same file the README
 * shows.
 *
 * It drives a headless Chromium directly over CDP (no test runner, no driver
 * dependency): it discovers the browser, opens it with --remote-debugging-port=0,
 * overrides the device metrics to 1280x800 at scale 1, waits for the page's fonts
 * and images, and captures a JPEG. The browser and its temporary profile are
 * removed when it finishes.
 *
 * The dev server has to be running (`npm run dev`); the script checks that before
 * opening the browser so a refused connection is not mistaken for a page problem.
 * `--url` points it at another server and `--out` at another file, which is how
 * the check can run without touching the committed screenshot.
 *
 * CHROMIUM_PATH picks the browser; without it the usual names on PATH and the
 * Playwright cache in ~/.cache/ms-playwright are searched.
 *
 * Usage:
 *   npm run shot:readme
 *   npm run shot:readme -- --url http://127.0.0.1:4173 --out /tmp/player.jpg
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// SHOT_README_ROOT lets a caller resolve the default output inside another tree.
const ROOT = process.env.SHOT_README_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const WIDTH = 1280;
const HEIGHT = 800;
const SCALE = 1;
const QUALITY = 92;

function parseArgs(argv) {
  const options = {
    url: 'http://127.0.0.1:3000',
    out: join(ROOT, 'public', 'assets', 'readme', 'player.jpg'),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--url' || arg === '--out') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} necesita un valor`);
      options[arg.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`opcion desconocida ${arg}`);
    }
  }
  return options;
}

/**
 * The browser to drive: an explicit path, a known name on PATH, or the newest
 * Chromium the Playwright cache has (that is where the capture came from).
 */
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    for (const dir of (process.env.PATH ?? '').split(':')) {
      if (dir && existsSync(join(dir, name))) return join(dir, name);
    }
  }
  const cache = join(homedir(), '.cache', 'ms-playwright');
  try {
    const builds = readdirSync(cache)
      .filter((entry) => entry.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const build of builds) {
      for (const folder of ['chrome-linux64', 'chrome-linux']) {
        const binary = join(cache, build, folder, 'chrome');
        if (existsSync(binary)) return binary;
      }
    }
  } catch {
    // No cache: the error below explains what to set.
  }
  throw new Error('no se encontro Chromium; instala uno o pasa CHROMIUM_PATH=/ruta/al/chrome');
}

/** A tiny CDP client: request/response over one WebSocket, plus awaited events. */
function connectCdp(webSocketUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketUrl);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined && pending.has(message.id)) {
        const { done, fail } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) fail(new Error(`${message.error.message} (codigo ${message.error.code})`));
        else done(message.result);
      } else if (message.method) {
        for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      }
    });

    socket.addEventListener('error', () => {
      reject(new Error(`no se pudo abrir el WebSocket de CDP en ${webSocketUrl}`));
    });

    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}, sessionId) {
          return new Promise((done, fail) => {
            const id = ++nextId;
            pending.set(id, { done, fail });
            socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
          });
        },
        once(method, timeoutMs = 30_000) {
          return new Promise((done, fail) => {
            const timer = setTimeout(() => fail(new Error(`timeout esperando ${method}`)), timeoutMs);
            const listener = (params) => {
              clearTimeout(timer);
              listeners.set(method, (listeners.get(method) ?? []).filter((entry) => entry !== listener));
              done(params);
            };
            listeners.set(method, [...(listeners.get(method) ?? []), listener]);
          });
        },
        close() {
          socket.close();
        },
      });
    });
  });
}

/** Waits for the "DevTools listening on ws://..." line Chromium prints at startup. */
function devToolsUrl(process) {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      reject(new Error(`Chromium no abrio el puerto de depuracion:\n${output.trim()}`));
    }, 20_000);
    const onData = (chunk) => {
      output += String(chunk);
      const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        process.stderr.off('data', onData);
        resolve(match[1]);
      }
    };
    process.stderr.on('data', onData);
    process.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium termino antes de abrir CDP (codigo ${code}):\n${output.trim()}`));
    });
  });
}

/** The dev server has to answer before the browser is opened: a 404 is fine. */
async function checkServer(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    throw new Error(
      `el dev server no responde en ${url} (${error.message}); levanta npm run dev o pasa --url`,
    );
  }
}

/** Fonts and images have to be in place, or the shot catches the layout mid-load. */
const SETTLE = `(async () => {
  await document.fonts.ready;
  await Promise.all(
    Array.from(document.images).map((image) =>
      image.complete
        ? undefined
        : new Promise((done) => {
            image.onload = done;
            image.onerror = done;
          }),
    ),
  );
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
})()`;

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const chromium = findChromium();
  await checkServer(options.url);

  const profile = mkdtempSync(join(tmpdir(), 'shot-readme-'));
  const browser = spawn(
    chromium,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--window-size=${WIDTH},${HEIGHT}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let cdp = null;
  try {
    cdp = await connectCdp(await devToolsUrl(browser));
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE, mobile: false },
      sessionId,
    );

    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: options.url }, sessionId);
    await loaded;
    await cdp.send('Runtime.evaluate', { expression: SETTLE, awaitPromise: true }, sessionId);
    await new Promise((done) => setTimeout(done, 400));

    const { data } = await cdp.send(
      'Page.captureScreenshot',
      { format: 'jpeg', quality: QUALITY, fromSurface: true, captureBeyondViewport: false },
      sessionId,
    );
    const image = Buffer.from(data, 'base64');
    mkdirSync(dirname(options.out), { recursive: true });
    writeFileSync(options.out, image);

    console.log(`${WIDTH}x${HEIGHT} dpr ${SCALE} -> ${options.out} (${image.length} bytes)`);
  } finally {
    cdp?.close();
    browser.kill('SIGTERM');
    rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`error: ${error.message}`);
  process.exit(1);
});
