#!/usr/bin/env node
/**
 * Layout guard: the deck and the OLED are held together by measurements.
 *
 * Every rule that keeps the portrait deck inside 734px and the landscape one
 * inside 338px is a cascade interaction: a flex item's automatic minimum, the
 * order of two media blocks, a percentage basis that only resolves against a
 * definite width. None of that is visible to `tsc` or to vitest, and a change
 * that looks cosmetic has already broken it once (`.oled-screen`'s `width:
 * 46%` was doing the work of `min-width: 0`, and removing it left the deck at
 * 180px with the transport crushed to 44).
 *
 * So the numbers are checked the way they were found: in a real browser, at the
 * two viewports of the phone. Chromium is the one Playwright already caches;
 * when there is none the check says SKIP and exits 0, because a machine without
 * a browser cannot measure and should not pretend it did.
 *
 * Run with: npm run check:layout (bin/ uses dist/, so build first).
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(projectRoot, 'dist');

if (!existsSync(path.join(distDir, 'index.html'))) {
  console.error('check-layout: dist/index.html is missing. Run `npm run build` first.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.map': 'application/json',
};

/** Chromium shipped with the Playwright cache, or any system Chrome. */
function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const cache = path.join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cache)) {
    const builds = readdirSync(cache)
      .filter((name) => name.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const build of builds) {
      for (const candidate of [
        path.join(cache, build, 'chrome-linux64', 'chrome'),
        path.join(cache, build, 'chrome-linux', 'chrome'),
      ]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  for (const candidate of [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function serveDist() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const filePath = path.join(distDir, relative);
    if (!filePath.startsWith(distDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(readFileSync(filePath));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function waitForTarget(port, url) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const answer = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await answer.json();
      const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Chromium never published a page target');
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  let nextId = 0;
  const ready = new Promise((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('CDP socket failed'));
  });
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const waiter = message.id ? pending.get(message.id) : null;
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  };
  const send = async (method, params = {}) => {
    await ready;
    const id = (nextId += 1);
    const answer = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    ws.send(JSON.stringify({ id, method, params }));
    return answer;
  };
  return { send, close: () => ws.close() };
}

const MEASURE = `(async () => {
  await document.fonts.ready;
  const rect = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { top: Math.round(box.top), bottom: Math.round(box.bottom), height: Math.round(box.height), left: Math.round(box.left), right: Math.round(box.right), width: Math.round(box.width) };
  };
  const screen = document.querySelector('.app-screen');
  const wheel = document.querySelector('.deck-dial');
  const roller = document.querySelector('.deck-dial-mini');
  return {
    vw: innerWidth,
    vh: innerHeight,
    appVh: getComputedStyle(document.documentElement).getPropertyValue('--app-vh').trim(),
    screen: { client: screen.clientHeight, scroll: screen.scrollHeight, overflow: getComputedStyle(screen).overflowY },
    deck: rect('.deck-shell'),
    // The split cannot rest on the panel's content: its classic layout is 552px
    // wide (cover + notes), which is more than the 46% column.
    oled: { ...rect('.oled-screen'), minWidth: getComputedStyle(document.querySelector('.oled-screen')).minWidth },
    wheel: { display: wheel ? getComputedStyle(wheel).display : 'missing' },
    roller: { display: roller ? getComputedStyle(roller).display : 'missing', ...rect('.deck-dial-mini') },
    transport: rect('.deck-transport'),
    seek: rect('.deck-seek'),
    dock: rect('.deck-dock'),
  };
})()`;

const failures = [];
const notes = [];

function check(label, condition, detail) {
  if (condition) notes.push(`  ok   ${label}`);
  else failures.push(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
}

function expectWithin(label, value, expected, tolerance) {
  check(label, Math.abs(value - expected) <= tolerance, `got ${value}, expected ${expected} ±${tolerance}`);
}

function expectInside(label, bottom, vh) {
  check(label, bottom <= vh, `bottom ${bottom} is past the ${vh}px window`);
}

async function run() {
  const chrome = findChrome();
  if (!chrome) {
    console.log('check-layout: SKIP — no Chromium found (set CHROME_PATH to run it).');
    return;
  }

  const server = await serveDist();
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  const profile = path.join(tmpdir(), `monolith-layout-${process.pid}`);
  mkdirSync(profile, { recursive: true });

  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-sandbox',
      '--force-device-scale-factor=2',
      url,
    ],
    { stdio: 'ignore' },
  );

  const cleanup = () => {
    browser.kill('SIGKILL');
    server.close();
    rmSync(profile, { recursive: true, force: true });
  };

  try {
    // The port Chrome picked is written to the profile once it is listening.
    let wsUrl = null;
    for (let attempt = 0; attempt < 120 && !wsUrl; attempt += 1) {
      const file = path.join(profile, 'DevToolsActivePort');
      if (existsSync(file)) {
        const [line] = readFileSync(file, 'utf8').split('\n');
        const debugPort = Number(line);
        if (debugPort > 0) wsUrl = await waitForTarget(debugPort, url);
      }
      if (!wsUrl) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!wsUrl) throw new Error('Chromium did not start');

    const cdp = connect(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const cases = [
      { name: 'horizontal 734x338', width: 734, height: 338 },
      { name: 'retrato 338x734', width: 338, height: 734 },
    ];

    for (const testCase of cases) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: testCase.width,
        height: testCase.height,
        deviceScaleFactor: 2,
        mobile: true,
        screenOrientation: {
          type: testCase.width >= testCase.height ? 'landscapePrimary' : 'portraitPrimary',
          angle: testCase.width >= testCase.height ? 90 : 0,
        },
      });
      await cdp.send('Page.navigate', { url });
      let data = null;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const answer = await cdp.send('Runtime.evaluate', {
          expression: MEASURE,
          awaitPromise: true,
          returnByValue: true,
        });
        data = answer?.result?.value ?? null;
        if (data && data.appVh === `${testCase.height}px` && data.deck && data.deck.height > 100) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!data) throw new Error(`${testCase.name}: the deck never rendered`);

      console.log(`\n${testCase.name}  (vw ${data.vw}, vh ${data.vh}, --app-vh ${data.appVh})`);
      check(`${testCase.name}: viewport`, data.vw === testCase.width && data.vh === testCase.height, `got ${data.vw}x${data.vh}`);

      if (testCase.width > testCase.height) {
        const split = data.oled.width / data.vw;
        check('columnas 46/54', split > 0.44 && split < 0.48, `OLED ${Math.round(split * 100)}% del ancho`);
        check(
          'el split del OLED no depende de su contenido',
          data.oled.minWidth === '0px',
          `min-width ${data.oled.minWidth}: el panel mide más que su columna y crece`
        );
        check('columnas sin solaparse', data.oled.right <= data.deck.left + 1, `OLED hasta ${data.oled.right}, deck desde ${data.deck.left}`);
        check('rodillo visible', data.roller.display !== 'none' && data.roller.display !== 'missing');
        check('rueda oculta', data.wheel.display === 'none', `display ${data.wheel.display}`);
        expectWithin('rodillo 44x96', data.roller.height, 96, 1);
        check('sin scroll', data.screen.scroll <= data.screen.client + 1, `${data.screen.scroll} en ${data.screen.client}`);
      } else {
        check('rueda visible', data.wheel.display !== 'none', `display ${data.wheel.display}`);
        check('rodillo oculto', data.roller.display === 'none', `display ${data.roller.display}`);
        expectWithin('deck 385 de alto', data.deck.height, 385, 4);
        expectWithin('vidrio 347 de alto', data.oled.height, 347, 4);
        check('sin scroll', data.screen.scroll <= data.screen.client + 1, `${data.screen.scroll} en ${data.screen.client}`);
      }

      expectWithin('transporte 76 de alto', data.transport.height, 76, 4);
      expectWithin('seek 28 de alto', data.seek.height, 28, 4);
      expectWithin('dock 78 de alto', data.dock.height, 78, 6);
      expectInside('transporte dentro del vidrio', data.transport.bottom, data.vh);
      expectInside('seek dentro del vidrio', data.seek.bottom, data.vh);
      expectInside('dock dentro del vidrio', data.dock.bottom, data.vh);
      check('deck dentro del vidrio', data.deck.bottom <= data.vh && data.deck.right <= data.vw, `hasta ${data.deck.bottom}/${data.deck.right}`);
    }

    cdp.close();
  } finally {
    cleanup();
  }

  for (const line of notes) console.log(line);
  if (failures.length > 0) {
    console.error('\ncheck-layout: el layout se movió.');
    for (const line of failures) console.error(line);
    process.exitCode = 1;
    return;
  }
  console.log('\ncheck-layout: las dos ventanas miden lo que deben.');
}

await run();
