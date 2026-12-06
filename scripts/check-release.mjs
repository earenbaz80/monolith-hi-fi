#!/usr/bin/env node
/**
 * Checks that the APK the feed points at is the APK the feed describes.
 *
 * The update feed publishes a sha256 so the user can check the file they
 * download. Nothing verified that the asset behind `android.downloadUrl` still
 * had those bytes: a release left half-published, or re-uploaded without
 * updating the feed, offered an update and delivered a different binary. This
 * script downloads that asset and compares it with the feed, so the answer comes
 * before publishing instead of after.
 *
 * It is not part of `npm run verify`: a release that has not been published yet
 * would fail the chain on every push. It runs while preparing a release:
 *
 *   npm run check:release                 # public/version.json of this checkout
 *   npm run check:release -- <feed-url>   # a published feed
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_FEED = join(ROOT, 'public', 'version.json');
const TIMEOUT_MS = 60_000;

function fail(lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

async function loadFeed(target) {
  if (!target) {
    return JSON.parse(readFileSync(LOCAL_FEED, 'utf8'));
  }
  const res = await fetch(target, { headers: { Accept: 'application/json' } });
  if (!res.ok) fail([`el feed no respondio: HTTP ${res.status} (${target})`]);
  return res.json();
}

const feed = await loadFeed(process.argv[2]);
const url = feed?.android?.downloadUrl ?? feed?.downloadUrl;
const expected = String(feed?.android?.sha256 ?? feed?.sha256 ?? '').toLowerCase();

if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
  fail(['el feed no trae un downloadUrl https valido']);
}
if (!/^[a-f0-9]{64}$/.test(expected)) {
  fail(['el feed no trae un sha256 valido: no hay nada que comparar']);
}

console.log(`feed      ${feed.version ?? '?'} (versionCode ${feed?.android?.versionCode ?? '?'})`);
console.log(`esperado  ${expected}`);
console.log(`asset     ${url}`);

let res;
try {
  res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
} catch (err) {
  fail([`no se pudo descargar el asset: ${err instanceof Error ? err.message : String(err)}`]);
}
if (!res.ok) {
  fail([
    `el asset no existe o no es publico: HTTP ${res.status}`,
    'subi el APK al release antes de empujar el feed (ver docs/release-1.0.4-publish.md)',
  ]);
}

const bytes = Buffer.from(await res.arrayBuffer());
const actual = createHash('sha256').update(bytes).digest('hex');
console.log(`obtenido  ${actual}`);

if (actual !== expected) {
  fail([
    `el asset NO coincide con el feed (${bytes.length} bytes descargados)`,
    'el feed ofrece una actualizacion y entrega otro binario: subi este build o corregi el sha antes de publicar',
  ]);
}

console.log(`OK: el asset coincide con el feed (${bytes.length} bytes)`);
