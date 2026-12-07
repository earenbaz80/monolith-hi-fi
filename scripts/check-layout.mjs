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
 * viewports of the phone, plus the one branch the phone never shows — the
 * three-button navigation bar, whose 48px strip is simulated the same way the
 * app publishes it (`data-nav-bar` + `--app-inset-bottom`).
 *
 * The corner treatment is checked here too, but in the sheet instead of the DOM:
 * the bevel only exists above Chrome 139, and the fallback that squares the
 * boxes when it is missing lives in a block nothing would notice disappearing.
 *
 * Chromium is the one Playwright already caches. When there is none the check
 * fails instead of skipping: a guard that skips in CI is a guard that never
 * runs, and the last two defects here were selector leaks it could have caught.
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

async function waitForTarget(port) {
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function evaluate(cdp, expression) {
  const answer = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (answer?.exceptionDetails) {
    throw new Error(answer.exceptionDetails.exception?.description ?? 'evaluate failed');
  }
  return answer?.result?.value ?? null;
}

/**
 * The view is switched through the stored preference and a reload, not by
 * clicking its button: the button's accessible name is translated, and the
 * headless browser here runs in whatever locale the machine has (it came up in
 * German), so `aria-label` lookups would only work on the author's phone.
 */
const CAROUSEL_PREF_KEY = 'monolith-carousel-3d-v1';

async function setCarouselView(cdp, carousel) {
  await evaluate(
    cdp,
    `(() => { localStorage.setItem('${CAROUSEL_PREF_KEY}', '${carousel}'); location.reload(); return true; })()`
  );
  await sleep(300);
}

const MEASURE = `(async () => {
  await document.fonts.ready;
  const box = (el) => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      height: Math.round(rect.height),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
    };
  };
  const rect = (selector) => box(document.querySelector(selector));
  const screen = document.querySelector('.app-screen');
  // The shell mounts a frame after --app-vh is published: without this the
  // measurement threw on the first read and killed the whole run.
  if (!screen || !document.querySelector('.deck-shell')) return null;
  const wheel = document.querySelector('.deck-dial');
  const roller = document.querySelector('.deck-dial-mini');
  const label = document.querySelector('.oled-classic .oled-cover-label');
  const labelText = label ? label.querySelector('.truncate') : null;
  const labelStyle = labelText ? getComputedStyle(labelText) : null;
  const cards = [...document.querySelectorAll('.oled-track .oled-cover')];
  // The deck's seam row is the shell's first child and its two buttons are the
  // Auto-Gain latch and the DAC stage latch. They are picked by position, not
  // by aria-label: the labels are translated and the headless browser comes up
  // in whatever locale the machine has.
  const seam = document.querySelector('.deck-shell > div');
  const seamButtons = seam ? [...seam.querySelectorAll(':scope > button')] : [];
  const stripButtons = [...document.querySelectorAll('.oled-classic-strip button')];
  return {
    vw: innerWidth,
    vh: innerHeight,
    appVh: getComputedStyle(document.documentElement).getPropertyValue('--app-vh').trim(),
    // The split is the stylesheet's number; the boxes say whether the render
    // followed it. Both are read here so a window can assert it got one column.
    twoPane: getComputedStyle(document.documentElement).getPropertyValue('--two-pane').trim(),
    scrollWidth: document.scrollingElement.scrollWidth,
    chassis: rect('.app-chassis'),
    screenBox: rect('.app-screen'),
    player: rect('.app-player'),
    pane: rect('.app-pane'),
    inset: getComputedStyle(document.documentElement).getPropertyValue('--app-inset-bottom').trim(),
    navBar: document.documentElement.hasAttribute('data-nav-bar'),
    doc: { client: document.scrollingElement.clientHeight, scroll: document.scrollingElement.scrollHeight },
    screen: {
      top: Math.round(screen.getBoundingClientRect().top),
      client: screen.clientHeight,
      scroll: screen.scrollHeight,
      overflow: getComputedStyle(screen).overflowY,
    },
    deck: rect('.deck-shell'),
    // The split cannot rest on the panel's content: its classic layout is 552px
    // wide (cover + notes), which is more than the 46% column.
    oled: { ...rect('.oled-screen'), minWidth: getComputedStyle(document.querySelector('.oled-screen')).minWidth },
    wheel: { display: wheel ? getComputedStyle(wheel).display : 'missing' },
    roller: { display: roller ? getComputedStyle(roller).display : 'missing', ...rect('.deck-dial-mini') },
    transport: rect('.deck-transport'),
    seek: rect('.deck-seek'),
    dock: rect('.deck-dock'),
    bay: rect('.oled-bay'),
    art: rect('.oled-cover-hero'),
    strip: rect('.oled-classic-strip'),
    stripButtons: stripButtons.map(box),
    seamButtons: seamButtons.map(box),
    label: labelText ? {
      ...box(labelText),
      whiteSpace: labelStyle.whiteSpace,
      clientWidth: labelText.clientWidth,
      scrollWidth: labelText.scrollWidth,
      fits: labelText.scrollWidth <= labelText.clientWidth + 1,
      lines: Math.round(labelText.getBoundingClientRect().height / parseFloat(labelStyle.lineHeight)),
    } : null,
    cards: cards.map((card) => {
      const text = card.querySelector('.oled-cover-label .truncate');
      if (!text) return null;
      return { whiteSpace: getComputedStyle(text).whiteSpace, text: (text.textContent || '').trim().slice(0, 18) };
    }),
  };
})()`;

async function measure(cdp) {
  return evaluate(cdp, MEASURE);
}

async function measureUntil(cdp, predicate, what) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const data = await measure(cdp);
    if (data && predicate(data)) return data;
    await sleep(150);
  }
  throw new Error(`${what}: the layout never reached the expected state`);
}

const failures = [];
const notes = [];
let windowCount = 0;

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

/** Two boxes share no pixel (touching edges count as clear). */
function expectNoOverlap(label, first, second) {
  const clear =
    !!first &&
    !!second &&
    (first.right <= second.left ||
      first.left >= second.right ||
      first.bottom <= second.top ||
      first.top >= second.bottom);
  check(
    label,
    clear,
    first && second
      ? `${first.left}-${first.right} x ${first.top}-${first.bottom} vs ${second.left}-${second.right} x ${second.top}-${second.bottom}`
      : 'a box is missing'
  );
}

function expectInsideBox(label, inner, outer) {
  const inside =
    !!inner &&
    !!outer &&
    inner.left >= outer.left - 1 &&
    inner.right <= outer.right + 1 &&
    inner.top >= outer.top - 1 &&
    inner.bottom <= outer.bottom + 1;
  check(
    label,
    inside,
    inner && outer ? `${inner.left}-${inner.right} x ${inner.top}-${inner.bottom} in ${outer.left}-${outer.right} x ${outer.top}-${outer.bottom}` : 'a box is missing'
  );
}

/**
 * The bevel that cuts the corners only exists from Chrome 139; below that the
 * radii come back as soft corners, so src/index.css squares every box through
 * `@supports not (corner-shape: bevel)`. Losing that block is silent in the
 * browser -- the app just looks softly rounded on an old WebView -- and it can
 * go away with a Tailwind change or a radius added to the scale and not to the
 * fallback. So the compiled sheet is read here, next to the measurements.
 */
function checkCornerFallback() {
  const assetsDir = path.join(distDir, 'assets');
  const sheets = existsSync(assetsDir)
    ? readdirSync(assetsDir).filter((name) => name.endsWith('.css'))
    : [];
  const css = sheets.map((name) => readFileSync(path.join(assetsDir, name), 'utf8')).join('\n');

  const marker = /@supports not \(\s*corner-shape:\s*bevel\s*\)/.exec(css);
  check(
    '@supports not (corner-shape: bevel) sigue en el CSS compilado',
    marker !== null,
    sheets.length === 0 ? 'no hay hoja de estilos en dist/assets' : `${sheets.length} hoja(s) revisada(s)`
  );
  if (!marker) return;

  // The block is a couple of rules long and sits at the end of the sheet: a
  // slice reads it without parsing the braces it nests.
  const block = css.slice(marker.index, marker.index + 800);
  const zeroed = new Set(
    [...block.matchAll(/--radius-([a-z0-9]+):0(?![.\d])/g)].map((match) => `--radius-${match[1]}`)
  );
  const used = new Set(
    [...css.matchAll(/border-radius:var\((--radius-[a-z0-9]+)\)/g)].map((match) => match[1])
  );
  const uncovered = [...used].filter((name) => !zeroed.has(name));

  check(
    'el fallback pone en 0 cada radio que usan las utilidades',
    used.size > 0 && uncovered.length === 0,
    used.size === 0
      ? 'ninguna utilidad usa var(--radius-*): el fallback ya no alcanza a nadie'
      : `sin 0 en el fallback: ${uncovered.join(', ')}`
  );
  check(
    'los recuadros que alojan teclas cortadas también caen a recto',
    /\.chamfer-slot\{border-radius:0\}/.test(block),
    'son los cortes fuera de la escala y quedarían redondeados'
  );
}

async function run() {
  checkCornerFallback();

  const chrome = findChrome();
  if (!chrome) {
    console.error('check-layout: no Chromium found. Set CHROME_PATH, or install one with');
    console.error('  bunx playwright install --with-deps chromium');
    process.exitCode = 1;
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
    { stdio: 'ignore' }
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
        if (debugPort > 0) wsUrl = await waitForTarget(debugPort);
      }
      if (!wsUrl) await sleep(250);
    }
    if (!wsUrl) throw new Error('Chromium did not start');

    const cdp = connect(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const cases = [
      { name: 'horizontal 734x338', width: 734, height: 338, kind: 'landscape' },
      { name: 'retrato 338x734', width: 338, height: 734, kind: 'portrait' },
      // The branch the phone never shows: a three-button bar takes 48px, which
      // is what the native inset plugin exists for and what nobody had measured.
      { name: 'horizontal 734x338 + barra 48px', width: 734, height: 338, navBar: true, kind: 'landscape' },
      // The two-pane split at both densities of the Fold's inner screen. The app
      // only ships to phones and foldables, so no desktop window is measured.
      { name: 'dos paneles 932x704', width: 932, height: 704, kind: 'twoPane' },
      { name: 'dos paneles 816x616', width: 816, height: 616, kind: 'twoPane' },
    ];

    for (const testCase of cases) {
      windowCount += 1;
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
        await sleep(250);
      }
      if (!data) throw new Error(`${testCase.name}: the deck never rendered`);

      console.log(`\n${testCase.name}  (vw ${data.vw}, vh ${data.vh}, --app-vh ${data.appVh})`);
      check(`${testCase.name}: viewport`, data.vw === testCase.width && data.vh === testCase.height, `got ${data.vw}x${data.vh}`);

      /**
       * Waits for the app after a load and re-applies the bar: the two writes
       * MainActivity's numbers produce (the strip is reserved and the CSS branch
       * that gives up no-scroll is switched on), which a reload wipes.
       */
      const boot = async () => {
        await measureUntil(
          cdp,
          (state) => state.appVh === `${testCase.height}px` && !!state.deck && state.deck.height > 100,
          `${testCase.name}: app`
        );
        if (!testCase.navBar) return;
        await evaluate(
          cdp,
          `(() => {
            document.documentElement.setAttribute('data-nav-bar', '');
            document.documentElement.style.setProperty('--app-inset-bottom', '48px');
            return true;
          })()`
        );
        await sleep(200);
      };

      await boot();
      data = (await measure(cdp)) ?? data;

      if (testCase.navBar) {
        check(`${testCase.name}: la franja se declara`, data.inset === '48px', `--app-inset-bottom ${data.inset}`);
        check(`${testCase.name}: la rama de la barra esta activa`, data.navBar);
        expectWithin(`${testCase.name}: el shell resta la franja`, data.screen.client, data.vh - 2 - 48, 2);
        check(
          `${testCase.name}: la pagina no scrollea`,
          data.doc.scroll <= data.doc.client + 1,
          `documento ${data.doc.scroll} en ${data.doc.client}`
        );
        check(
          `${testCase.name}: el contenido se alcanza scrolleando`,
          data.screen.scroll > data.screen.client + 1,
          `${data.screen.scroll} en ${data.screen.client}`
        );
        check(
          `${testCase.name}: el dock queda alcanzable`,
          data.dock.bottom - data.screen.top <= data.screen.scroll,
          `dock hasta ${data.dock.bottom}, contenido ${data.screen.scroll}`
        );
      }

      // The chassis is the window at every width: no centred column, no side
      // margins, and nothing may push the document wider than the window.
      check(
        `${testCase.name}: el chasis ocupa el ancho`,
        data.chassis && data.chassis.left === 0 && data.chassis.width === data.vw,
        `chasis ${data.chassis ? `${data.chassis.left}..${data.chassis.right}` : 'missing'} en ${data.vw}`
      );
      check(
        `${testCase.name}: no desborda a lo ancho`,
        data.scrollWidth <= data.vw + 1,
        `documento ${data.scrollWidth} en ${data.vw}`
      );
      check(
        `${testCase.name}: el dock entra en la ventana`,
        data.dock && data.dock.left >= -1 && data.dock.right <= data.vw + 1,
        `dock ${data.dock ? `${data.dock.left}..${data.dock.right}` : 'missing'} en ${data.vw}`
      );

      if (testCase.kind === 'twoPane') {
        check(`${testCase.name}: el corte esta activo`, data.twoPane === '1', `--two-pane ${data.twoPane}`);
        // One missing column is a finding, not a crash: the rest of the window
        // still gets measured and reported.
        const bothColumns = !!(data.pane && data.player);
        check(
          `${testCase.name}: deck y panel montados`,
          bothColumns,
          bothColumns ? '' : `deck ${data.player ? 'ok' : 'missing'}, panel ${data.pane ? 'ok' : 'missing'}`
        );
        if (bothColumns) {
          check(
            `${testCase.name}: deck y panel lado a lado`,
            data.player.right <= data.pane.left + 1,
            `deck hasta ${data.player.right}, panel desde ${data.pane.left}`
          );
          // The deck takes 52% and the panel the rest; the floors (320/240)
          // only matter below the breakpoint, so every window here splits plain.
          const deckShare = data.player.width / data.screenBox.width;
          check(
            `${testCase.name}: deck 52%`,
            deckShare > 0.51 && deckShare < 0.53,
            `${Math.round(deckShare * 100)}% de ${data.screenBox.width}`
          );
          expectWithin(`${testCase.name}: panel el resto`, data.pane.width, data.screenBox.width - data.player.width, 2);
          check(
            `${testCase.name}: el panel mide lo alto del deck`,
            Math.abs(data.pane.height - data.player.height) <= 2,
            `panel ${data.pane.height}, deck ${data.player.height}`
          );
          check(
            `${testCase.name}: el dock vive en la columna del deck`,
            data.dock.width <= data.player.width + 1,
            `dock ${data.dock.width} en deck ${data.player.width}`
          );
        }
        check('rueda visible', data.wheel.display !== 'none', `display ${data.wheel.display}`);
        check('rodillo oculto', data.roller.display === 'none', `display ${data.roller.display}`);
        check('sin scroll', data.screen.scroll <= data.screen.client + 1, `${data.screen.scroll} en ${data.screen.client}`);
      } else if (testCase.kind === 'landscape') {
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
        if (!testCase.navBar) {
          check('sin scroll', data.screen.scroll <= data.screen.client + 1, `${data.screen.scroll} en ${data.screen.client}`);
        }
      } else if (testCase.kind === 'portrait') {
        check('rueda visible', data.wheel.display !== 'none', `display ${data.wheel.display}`);
        check('rodillo oculto', data.roller.display === 'none', `display ${data.roller.display}`);
        expectWithin('deck 385 de alto', data.deck.height, 385, 4);
        expectWithin('vidrio 347 de alto', data.oled.height, 347, 4);
        check('sin scroll', data.screen.scroll <= data.screen.client + 1, `${data.screen.scroll} en ${data.screen.client}`);
      }

      // Two heights, because the keys have two: on the wide deck the play is
      // 100 with the -my-2 that makes it float, so the row is 84; under 460
      // the keys keep their old 92 and the row stays at 76.
      const transportHeight = testCase.width < 460 ? 76 : 84;
      expectWithin(`transporte ${transportHeight} de alto`, data.transport.height, transportHeight, 4);
      expectWithin('seek 28 de alto', data.seek.height, 28, 4);
      expectWithin('dock 78 de alto', data.dock.height, 78, 6);
      expectInside('transporte dentro del vidrio', data.transport.bottom, data.vh);
      expectInside('seek dentro del vidrio', data.seek.bottom, data.vh);
      expectInside('dock dentro del vidrio', data.dock.bottom, data.vh);
      if (testCase.navBar) {
        check(
          `${testCase.name}: el deck queda dentro del area scrolleable`,
          data.deck.bottom - data.screen.top <= data.screen.scroll && data.deck.right <= data.vw,
          `hasta ${data.deck.bottom}/${data.deck.right}, contenido ${data.screen.scroll}`
        );
      } else {
        check('deck dentro del vidrio', data.deck.bottom <= data.vh && data.deck.right <= data.vw, `hasta ${data.deck.bottom}/${data.deck.right}`);
      }

      // The classic cover's switches ride a strip under the picture, the same
      // place the carousel prints them, and the label takes the whole width of
      // the art and wraps instead of ending in an ellipsis: neither may sit on
      // the picture.
      await setCarouselView(cdp, false);
      await boot();
      const classic = await measureUntil(cdp, (state) => !!state.label && !!state.strip, `${testCase.name}: vista clásica`);
      check(`${testCase.name}: etiqueta del album en el clasico`, !!classic.label);
      check(`${testCase.name}: tira de vistas en el clasico`, !!classic.strip);
      if (classic.label && classic.strip && classic.art) {
        check(
          `${testCase.name}: la etiqueta del album corta en renglones`,
          classic.label.whiteSpace === 'normal',
          `white-space ${classic.label.whiteSpace}`
        );
        check(
          `${testCase.name}: la etiqueta entra sin puntos suspensivos`,
          classic.label.fits,
          `${classic.label.scrollWidth}px de texto en ${classic.label.clientWidth}px`
        );
        expectNoOverlap(`${testCase.name}: la tira no tapa la etiqueta`, classic.label, classic.strip);
        expectInsideBox(`${testCase.name}: la etiqueta vive dentro del arte`, classic.label, classic.art);
        expectInsideBox(`${testCase.name}: la tira vive dentro del panel`, classic.strip, classic.bay);
        expectNoOverlap(`${testCase.name}: la tira no tapa el arte`, classic.strip, classic.art);
        check(
          `${testCase.name}: la tira va debajo del arte`,
          classic.strip.top >= classic.art.bottom - 1,
          `tira desde ${classic.strip.top}, arte hasta ${classic.art.bottom}`
        );
        // The bay's padding is the strip's room: when the art fills the glass it
        // ends at the bay's bottom and the strip reaches it. A glass taller than
        // the art's ceiling stops the art early, and the surplus reads as air
        // under the strip, which is the composition, not a lost edge.
        if (classic.art.bottom >= classic.bay.bottom - 20) {
          check(
            `${testCase.name}: la tira baja hasta el borde del panel`,
            classic.bay.bottom - classic.strip.bottom <= 13,
            `tira hasta ${classic.strip.bottom}, panel hasta ${classic.bay.bottom}`
          );
        }
        // The 12px bay padding exists for this: the deck's chips are 44px
        // targets whose boxes climb into the glass, and with 20px less padding
        // the strip's buttons landed on the DAC stage latch and the tap went to
        // the deck. The boxes must stay clear of each other, not just look it.
        check(
          `${testCase.name}: los tres switches estan en la tira`,
          classic.stripButtons.length === 3,
          `got ${classic.stripButtons.length}`
        );
        check(
          `${testCase.name}: los dos chips del deck se miden`,
          classic.seamButtons.length === 2,
          `got ${classic.seamButtons.length}`
        );
        classic.stripButtons.forEach((button, buttonIndex) => {
          if (!button) return;
          classic.seamButtons.forEach((chip, chipIndex) => {
            if (!chip) return;
            expectNoOverlap(
              `${testCase.name}: el switch ${buttonIndex + 1} no pisa el chip ${chipIndex + 1} del deck`,
              button,
              chip
            );
          });
        });
      }

      // The cards keep one truncated line: wrapping there would take the art
      // they exist to show, and a selector without the classic scope brings it
      // back (it already happened once).
      await setCarouselView(cdp, true);
      await boot();
      const carousel = await measureUntil(
        cdp,
        (state) => state.cards.length > 0 && state.cards.every(Boolean),
        `${testCase.name}: carrusel`
      );
      check(`${testCase.name}: tarjetas del carrusel`, carousel.cards.length >= 1, `got ${carousel.cards.length}`);
      const wrapping = carousel.cards.filter((card) => card && card.whiteSpace !== 'nowrap');
      check(
        `${testCase.name}: las tarjetas no parten la etiqueta`,
        wrapping.length === 0,
        wrapping.map((card) => `${card.text}: ${card.whiteSpace}`).join(', ')
      );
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
  console.log(`\ncheck-layout: las ${windowCount} ventanas miden lo que deben.`);
}

await run();
