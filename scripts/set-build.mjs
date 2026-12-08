#!/usr/bin/env node
/**
 * Registers a built APK in the three places that describe it.
 *
 * The sha256 of a build cannot be known before the binary exists, so it is
 * written down afterwards: public/version.json (what the installed app reads),
 * the sha256 line of the release-note doc (what the release page shows) and the
 * runbook's table and references (what the release is checked against before
 * publishing). Editing those by hand is how the feed ends up pointing at one
 * binary while the page promises another, and check:draft would only catch it
 * once the APK was uploaded.
 *
 * This script reads the APK once, takes its sha256 and size, and validates the
 * versionName / versionCode Gradle wrote next to it (output-metadata.json)
 * against the feed: if the binary is not the build the feed announces, nothing
 * is written. Then it rewrites the three places and regenerates version.json's
 * notes by flattening the doc, which is the rule check:draft enforces, so the
 * feed cannot be left describing a sentence the doc no longer has.
 *
 * The APK itself is only read; this records what is on disk.
 *
 * SET_BUILD_ROOT lets the tests point the script at a fixture tree; without it
 * the runbook and the doc are the ones in this repository.
 *
 * Usage:
 *   npm run release:build
 *   npm run release:build -- path/to/app-release.apk
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.SET_BUILD_ROOT ?? join(SCRIPT_DIR, '..');
const DEFAULT_APK = 'android/app/build/outputs/apk/release/app-release.apk';
const FEED = 'public/version.json';

const problems = [];

/** The feed's notes format: non-empty lines, trimmed, joined by one space. */
function flattenReleaseNotes(markdown) {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}

/** The bytes grouped the way the doc and the runbook print them: `4 171 364`. */
function grouped(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** The abbreviated form the runbook uses in prose: `443a5afd…eb3c1`. */
function abbreviated(sha) {
  return `${sha.slice(0, 8)}…${sha.slice(-5)}`;
}

function readText(file) {
  try {
    return readFileSync(join(ROOT, file), 'utf8');
  } catch (error) {
    problems.push(`no se puede leer ${file} (${error.code || error.message})`);
    return null;
  }
}

const apkPath = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, DEFAULT_APK);
const apkFile = basename(apkPath);

let sha;
let size;
try {
  const bytes = readFileSync(apkPath);
  sha = createHash('sha256').update(bytes).digest('hex');
  size = statSync(apkPath).size;
} catch (error) {
  problems.push(`no se puede leer el APK ${apkPath} (${error.code || error.message})`);
}

// Gradle writes the version it built into output-metadata.json next to the APK;
// reading the binary's manifest is not possible without the SDK tools.
let metadata;
const metadataFile = join(dirname(apkPath), 'output-metadata.json');
try {
  metadata = JSON.parse(readFileSync(metadataFile, 'utf8'));
} catch (error) {
  problems.push(
    `no se puede leer ${basename(metadataFile)} junto al APK (${error.code || error.message})`,
    'sin eso no se puede validar que el binario sea el build que el feed anuncia',
  );
}

const feedText = readText(FEED);
const feed = feedText === null ? null : JSON.parse(feedText);
const version = String(feed?.version ?? '')
  .replace(/^v/i, '')
  .trim();
const notesDoc = join('docs', `release-notes-${version}-android.md`);
const runbook = join('docs', `release-${version}-publish.md`);
const doc = readText(notesDoc);
const runbookText = readText(runbook);

const element = Array.isArray(metadata?.elements)
  ? (metadata.elements.find((entry) => entry?.outputFile === apkFile) ?? metadata.elements[0])
  : null;
if (metadata && !element) {
  problems.push(`${basename(metadataFile)} no describe ${apkFile}`);
}
if (feed && !version) {
  problems.push('el feed no trae version: sin eso no se sabe que doc ni que runbook mirar');
}

if (element && feed) {
  const builtName = String(element.versionName ?? '');
  const builtCode = Number(element.versionCode);
  if (builtName !== String(feed.version)) {
    problems.push(
      `el APK dice versionName ${builtName || '(vacio)'} y el feed ${feed.version}`,
      'corre el bump de version o compila el build que el feed describe; no se escribe nada',
    );
  }
  if (builtCode !== Number(feed?.android?.versionCode)) {
    problems.push(
      `el APK dice versionCode ${Number.isFinite(builtCode) ? builtCode : '(vacio)'} ` +
        `y el feed ${feed?.android?.versionCode}`,
      'el binario no es el build que el feed anuncia; no se escribe nada',
    );
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`error: ${problem}`);
  process.exit(1);
}

const oldSha = String(feed?.android?.sha256 ?? '').toLowerCase();
const oldSize = Number.isInteger(feed?.android?.size) ? feed.android.size : null;

// --- doc: the sha256 line is rewritten as a whole ---------------------------

const docPattern = /sha256(\s*:\s*)`[a-f0-9]{64}`\s*\([\d\s.,\u00a0]*bytes\)/gi;
const docMatches = [...doc.matchAll(docPattern)];
if (docMatches.length === 0) {
  problems.push(
    `${notesDoc} no tiene la linea de sha256 y bytes`,
    'la pagina del release tiene que mostrar el hash del archivo: agregala y volve a correr',
  );
}
const docNew =
  docMatches.length === 0
    ? doc
    : doc.replace(docPattern, (_match, separator) => `sha256${separator}\`${sha}\` (${grouped(size)} bytes)`);

// --- runbook: table rows plus the references in prose -----------------------

// The prose repeats an abbreviated sha and the byte count: leaving them behind
// is exactly the stale-sha bug this script exists to prevent, so both the full
// and the abbreviated form, and the grouped size, are swapped wherever they are.
let runbookNew = runbookText;
if (runbookNew !== null) {
  const swaps = [];
  if (oldSha && oldSha !== sha) swaps.push([oldSha, sha]);
  if (oldSha && oldSha !== sha) swaps.push([`sha256:${abbreviated(oldSha)}`, `sha256:${abbreviated(sha)}`]);
  if (oldSize !== null && oldSize !== size) swaps.push([grouped(oldSize), grouped(size)]);
  for (const [from, to] of swaps) runbookNew = runbookNew.split(from).join(to);

  const bytesRow = /^(\|\s*bytes\s*\|\s*)([^|\n]*?)(\s*\|)$/m;
  const shaRow = /^(\|\s*sha256\s*\|\s*)([^|\n]*?)(\s*\|)$/m;
  if (!bytesRow.test(runbookNew) || !shaRow.test(runbookNew)) {
    problems.push(
      `${runbook} no tiene las filas | bytes | y | sha256 | de la tabla`,
      'la tabla es lo primero que se mira antes de publicar: sin ella no hay donde registrar el build',
    );
  } else {
    runbookNew = runbookNew
      .replace(bytesRow, (_match, prefix, _value, suffix) => `${prefix}${grouped(size)}${suffix}`)
      .replace(shaRow, (_match, prefix, _value, suffix) => `${prefix}\`${sha}\`${suffix}`);
  }
}

// --- feed: sha, size and the notes flattened from the doc -------------------

const feedNext = feed === null ? null : structuredClone(feed);
const notes = docNew === null ? null : flattenReleaseNotes(docNew);
if (feedNext) {
  feedNext.android = { ...feedNext.android, sha256: sha, size };
  feedNext.notes = notes;
}
const feedWritten = feedNext === null ? null : `${JSON.stringify(feedNext, null, 2)}\n`;

// --- the result has to agree with itself before anything is written ---------

if (docNew !== null) {
  if (!docNew.includes(`\`${sha}\``) || !docNew.includes(`(${grouped(size)} bytes)`)) {
    problems.push(`${notesDoc} no quedo con el sha256 y los bytes del APK`);
  }
  if (oldSha && oldSha !== sha && docNew.includes(oldSha)) {
    problems.push(`${notesDoc} todavia tiene el sha256 anterior`);
  }
}
if (runbookNew !== null) {
  if (!runbookNew.includes(sha) || !runbookNew.includes(grouped(size))) {
    problems.push(`${runbook} no quedo con el sha256 y los bytes del APK`);
  }
  if (oldSha && oldSha !== sha && runbookNew.includes(abbreviated(oldSha))) {
    problems.push(`${runbook} todavia referencia el sha256 anterior`);
  }
}
if (feedNext?.notes !== notes) {
  problems.push(`${FEED} no quedo con las notas aplanadas del doc`);
}

if (problems.length > 0) {
  console.error('\nNo se escribio nada:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

// --- write, only the files that changed -------------------------------------

const writes = [
  [FEED, feedText, feedWritten],
  [notesDoc, doc, docNew],
  [runbook, runbookText, runbookNew],
];
const report = [];
for (const [file, before, after] of writes) {
  if (before === after) {
    report.push(`${file.padEnd(38)} sin cambios`);
    continue;
  }
  writeFileSync(join(ROOT, file), after);
  report.push(`${file.padEnd(38)} escrito`);
}

console.log(`apk       ${apkFile}`);
console.log(`sha256    ${sha}`);
console.log(`bytes     ${size} (${grouped(size)})`);
console.log(`version   ${version} / ${element.versionCode} (coincide con output-metadata.json)`);
console.log(report.join('\n'));
console.log(`\nnotes     ${notes.length} caracteres aplanados desde ${notesDoc}`);
console.log(
  'Falta subir este build al borrador y confirmarlo con `npm run check:draft`: ' +
    'hasta entonces el feed describe un asset que el release todavia no tiene.',
);
