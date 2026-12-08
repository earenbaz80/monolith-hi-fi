#!/usr/bin/env node
/**
 * Fails when the draft release and the feed that describes it disagree.
 *
 * check-release.mjs downloads the published asset, and by then the feed is
 * already on `main`. This guard runs one step earlier, against the draft:
 *
 *   1. the digest GitHub stored for the uploaded asset has to be the sha256 in
 *      public/version.json, and its size the android.size there;
 *   2. the sha256 and the byte count the notes doc prints have to be the
 *      asset's, not just the feed's;
 *   3. the feed's `notes` have to be the exact flattening of
 *      docs/release-notes-<version>-android.md, and
 *   4. the draft's body has to be that same doc, unabridged (trailing whitespace
 *      is ignored: GitHub does not promise to keep it).
 *
 * Any of them drifts without noise. Rebuilding the APK and forgetting to
 * re-upload leaves the draft with the old bytes; editing one sentence of the
 * notes updates one copy and not the other. Both end up in front of the user as
 * an update that promises something else than it delivers.
 *
 * The last line of the doc prints the sha256 and the size of the build, and it
 * needs its own comparison: the feed's notes are flattened from that same doc,
 * so a stale line agrees with itself and every check above still passes while
 * the release page shows a hash no download can match.
 *
 * The flattening is the one the feed already carries: every non-empty line of
 * the doc, trimmed, joined by one space. The comparison is strict, so a changed
 * word, a dropped bullet or an extra blank line fails here instead of shipping.
 *
 * Reads only: never edits the feed and never touches the release. The release is
 * read with `gh`, which the account already uses for the draft. The tests point
 * CHECK_DRAFT_ROOT at a fixture tree and CHECK_DRAFT_ASSETS at the release JSON,
 * so they exercise the same comparison without a network or a logged-in gh; the
 * gh path itself is covered with a stub `gh` on PATH.
 *
 * Usage: npm run check:draft
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// CHECK_DRAFT_ROOT lets the tests point the guard at a fixture tree; without it
// the check reads this repository.
const ROOT = process.env.CHECK_DRAFT_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The feed's notes format: the doc's lines without the blank ones, trimmed and
 * joined by a single space. Exported so the test can state the rule directly.
 */
export function flattenReleaseNotes(markdown) {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}

/**
 * The sha256 and the byte count the notes doc prints for the build, or null for
 * each one the doc does not carry. The size is grouped the way the doc writes it
 * (`4 171 364 bytes`), so every non-digit before "bytes" is dropped.
 */
export function printedBuild(markdown) {
  const sha = markdown.match(/\bsha256\b[^a-f0-9]{0,40}([a-f0-9]{64})/i);
  const size = markdown.match(/([0-9][0-9 .,\u00a0]*)\s*bytes?\b/i);
  return {
    sha256: sha ? sha[1].toLowerCase() : null,
    size: size ? Number(size[1].replace(/[^0-9]/g, '')) : null,
  };
}

/** Where the two strings stop agreeing, with a little context on each side. */
export function firstDifference(expected, actual) {
  const limit = Math.min(expected.length, actual.length);
  let index = 0;
  while (index < limit && expected[index] === actual[index]) index += 1;
  const from = Math.max(0, index - 40);
  const snippet = (text) => text.slice(from, index + 40);
  return { index, expected: snippet(expected), actual: snippet(actual) };
}

function fail(...lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

let feed;
try {
  feed = JSON.parse(readFileSync(join(ROOT, 'public', 'version.json'), 'utf8'));
} catch (error) {
  fail(`no se puede leer public/version.json (${error.code || error.message})`);
}
const version = String(feed?.version ?? '')
  .replace(/^v/i, '')
  .trim();
if (!version) {
  fail('el feed no trae version: sin eso no se sabe que borrador ni que doc mirar');
}

// --- notes: version.json has to be the doc, flattened ----------------------

const notesDoc = join('docs', `release-notes-${version}-android.md`);
let doc;
try {
  doc = readFileSync(join(ROOT, notesDoc), 'utf8');
} catch (error) {
  fail(
    `no se puede leer ${notesDoc} (${error.code || error.message})`,
    'las notas del feed tienen que salir de ese doc: sin el no hay nada que comparar',
  );
}

const flattened = flattenReleaseNotes(doc);
const notes = typeof feed.notes === 'string' ? feed.notes : null;
if (notes === null) {
  fail('el feed no trae notes: el panel de actualizacion no mostraria nada');
}

console.log(`feed      ${feed.version ?? '?'} (versionCode ${feed?.android?.versionCode ?? '?'})`);
console.log(`notas     ${flattened.length} caracteres desde ${notesDoc}`);

if (flattened !== notes) {
  const diff = firstDifference(flattened, notes);
  fail(
    `las notas del feed no son el aplanado exacto de ${notesDoc}`,
    `primer diferencia en el caracter ${diff.index} (doc ${flattened.length}, feed ${notes.length})`,
    `doc   ...${JSON.stringify(diff.expected)}`,
    `feed  ...${JSON.stringify(diff.actual)}`,
    'regenera notes desde el doc antes de publicar (mismo texto, misma puntuacion)',
  );
}

// --- digest: the draft's asset has to be the bytes the feed promises --------

const url = feed?.android?.downloadUrl;
let assetName;
try {
  const parsed = new URL(typeof url === 'string' ? url : '');
  if (parsed.protocol !== 'https:') throw new Error('not https');
  assetName = parsed.pathname.split('/').pop();
} catch {
  fail('el feed no trae un downloadUrl https valido');
}
if (!assetName) {
  fail(`la URL del feed no nombra un asset: ${url}`);
}

const expected = String(feed?.android?.sha256 ?? '').toLowerCase();
if (!/^[a-f0-9]{64}$/.test(expected)) {
  fail('el feed no trae un sha256 valido: no hay nada que comparar');
}

const expectedSize = feed?.android?.size;
if (!Number.isInteger(expectedSize) || expectedSize <= 0) {
  fail('el feed no trae un size valido: no hay nada que comparar');
}

const tag = `v${version}`;
let releaseText;
if (process.env.CHECK_DRAFT_ASSETS) {
  releaseText = readFileSync(process.env.CHECK_DRAFT_ASSETS, 'utf8');
} else {
  try {
    releaseText = execFileSync('gh', ['release', 'view', tag, '--json', 'isDraft,tagName,body,assets'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = error?.stderr ? String(error.stderr).trim() : error.message;
    fail(`no se pudo leer el release ${tag} con gh: ${detail}`);
  }
}

let release;
try {
  release = JSON.parse(releaseText);
} catch (error) {
  fail(`el release ${tag} no es JSON valido (${error.message})`);
}

const assets = Array.isArray(release?.assets) ? release.assets : [];
const asset = assets.find((entry) => entry?.name === assetName);
if (!asset) {
  fail(
    `el borrador ${tag} no tiene el asset ${assetName}`,
    `assets subidos: ${assets.map((entry) => entry?.name).join(', ') || 'ninguno'}`,
    'subi el APK con el nombre que pide la URL del feed antes de publicar',
  );
}

const digest = String(asset.digest ?? '')
  .trim()
  .replace(/^sha256:/i, '')
  .toLowerCase();
if (!/^[a-f0-9]{64}$/.test(digest)) {
  fail(
    `el borrador ${tag} no trae un digest sha256 para ${assetName}: ${asset.digest ?? '(sin digest)'}`,
    'sin digest no se puede probar que el asset sea el que el feed describe',
  );
}

const size = Number.isInteger(asset.size) ? asset.size : null;
console.log(`asset     ${assetName} (${release?.isDraft ? 'borrador' : 'publicado'})`);
console.log(`esperado  ${expected} / ${expectedSize} bytes`);
console.log(`borrador  ${digest} / ${size ?? '(sin tamano)'} bytes`);

if (digest !== expected) {
  fail(
    `el asset del borrador NO coincide con el feed (${assetName})`,
    `esperado  ${expected}`,
    `borrador  ${digest}`,
    'el feed ofrece una actualizacion y el borrador tiene otro binario: ' +
      'subi este build o corregi el sha antes de publicar',
  );
}

if (size !== expectedSize) {
  fail(
    `el tamano del asset del borrador es otro que el del feed (${assetName})`,
    `esperado  ${expectedSize} bytes`,
    `borrador  ${size ?? '(sin tamano)'} bytes`,
    'subi el build que el feed describe o corregi android.size antes de publicar',
  );
}

// --- doc: what the page prints has to be the asset's bytes ------------------

const printed = printedBuild(doc);
console.log(`impreso   ${printed.sha256 ?? '(sin sha256)'} / ${printed.size ?? '(sin tamano)'} bytes`);

if (!printed.sha256) {
  fail(
    `${notesDoc} no imprime un sha256`,
    'la pagina del release tiene que mostrar el hash del archivo que se baja',
  );
}

if (printed.size === null) {
  fail(
    `${notesDoc} no imprime un tamano en bytes`,
    'la linea del sha256 tiene que cerrar con el tamano entre parentesis',
  );
}

if (printed.sha256 !== digest) {
  fail(
    `el sha256 impreso en ${notesDoc} no es el del asset del borrador`,
    `doc       ${printed.sha256}`,
    `asset     ${digest}`,
    'la pagina del release mostraria un sha que no corresponde al archivo: ' +
      'corregi esa linea del doc y regenera notes y el cuerpo',
  );
}

if (printed.size !== size) {
  fail(
    `el tamano impreso en ${notesDoc} no es el del asset del borrador`,
    `doc       ${printed.size} bytes`,
    `asset     ${size} bytes`,
    'corregi la linea del doc y regenera notes y el cuerpo',
  );
}

// --- body: the draft page has to show the same doc --------------------------

if (typeof release?.body !== 'string') {
  fail(
    'el borrador no trae cuerpo: no hay nada que comparar con el doc',
    `el release ${tag} tiene que mostrar ${notesDoc}`,
  );
}

const bodyText = release.body.trimEnd();
const docText = doc.trimEnd();
console.log(`cuerpo    ${bodyText.length} caracteres, ${notesDoc} tiene ${docText.length}`);

if (bodyText !== docText) {
  const diff = firstDifference(docText, bodyText);
  fail(
    `el cuerpo del borrador no es ${notesDoc}`,
    `primer diferencia en el caracter ${diff.index} (doc ${docText.length}, borrador ${bodyText.length})`,
    `doc       ...${JSON.stringify(diff.expected)}`,
    `borrador  ...${JSON.stringify(diff.actual)}`,
    `refrescalo con: gh release edit ${tag} --notes-file ${notesDoc}`,
  );
}

console.log('OK: el borrador coincide con el feed (digest, tamano, notas, doc y cuerpo)');
