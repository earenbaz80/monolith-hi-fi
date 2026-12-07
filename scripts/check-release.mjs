#!/usr/bin/env node
/**
 * Checks that the APK the feed points at is the APK the feed describes.
 *
 * The update feed publishes a sha256 so the user can check the file they
 * download. Nothing verified that the asset behind `android.downloadUrl` still
 * had those bytes: a release left half-published, or re-uploaded without
 * updating the feed, offered an update and delivered a different binary. This
 * script downloads that asset and compares it with public/version.json, so the
 * answer comes before the feed goes out instead of after.
 *
 * The URL is checked before anything is downloaded: it has to name the tag the
 * feed announces. A feed bumped to 1.0.4 with the 1.0.3 asset behind it
 * (or with a draft's `untagged-...` one) describes bytes nobody is served, and
 * the digest comparison alone would only prove the wrong file was uploaded.
 *
 * It is not part of `npm run verify`: while the release is still a draft its
 * assets are not public, so the download would fail on every push. It runs once
 * the draft is published and before the feed is pushed to main:
 *
 *   npm run check:release
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// CHECK_RELEASE_ROOT lets the tests point the guard at a fixture feed; without
// it the script checks this repository.
const ROOT = process.env.CHECK_RELEASE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

function fail(...lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

const feed = JSON.parse(readFileSync(join(ROOT, 'public', 'version.json'), 'utf8'));
const version = String(feed?.version ?? '').replace(/^v/i, '').trim();
const url = feed?.android?.downloadUrl;
const expected = String(feed?.android?.sha256 ?? '').toLowerCase();

if (!version) {
  fail('el feed no trae version: sin eso la URL no se puede atar a un tag');
}
if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
  fail('el feed no trae un downloadUrl https valido');
}

// GitHub carries the tag in the asset path, so the feed and the URL have to name
// the same release. The segment is matched whole: v1.0.4 must not accept the
// v1.0.40 asset, and a draft's untagged-... path is not the published tag.
const tag = `v${version}`;
let assetPath;
try {
  assetPath = new URL(url).pathname;
} catch {
  fail('el feed no trae un downloadUrl https valido');
}
if (!assetPath.includes(`/releases/download/${tag}/`)) {
  fail(
    `la URL no apunta al tag ${tag}: ${assetPath}`,
    `el feed anuncia ${version} y ofrece el asset de otro release; ` +
      'publica el tag antes de empujar el feed',
  );
}
if (!/^[a-f0-9]{64}$/.test(expected)) {
  fail('el feed no trae un sha256 valido: no hay nada que comparar');
}

console.log(`feed      ${feed.version ?? '?'} (versionCode ${feed?.android?.versionCode ?? '?'})`);
console.log(`esperado  ${expected}`);
console.log(`asset     ${url}`);

let bytes;
try {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) {
    fail(
      `el asset no existe o no es publico: HTTP ${res.status}`,
      'subilo al release antes de empujar el feed',
    );
  }
  bytes = Buffer.from(await res.arrayBuffer());
} catch (err) {
  fail(`no se pudo descargar el asset: ${err instanceof Error ? err.message : String(err)}`);
}

const actual = createHash('sha256').update(bytes).digest('hex');
console.log(`obtenido  ${actual}`);

if (actual !== expected) {
  fail(
    `el asset NO coincide con el feed (${bytes.length} bytes descargados)`,
    'el feed ofrece una actualizacion y entrega otro binario: subi este build o corregi el sha antes de publicar',
  );
}

console.log(`OK: el asset coincide con el feed (${bytes.length} bytes)`);
