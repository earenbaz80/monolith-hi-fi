#!/usr/bin/env node
/**
 * Fails when index.html or a stylesheet reaches out to a remote host.
 *
 * The player must open with no network: the UI fonts are bundled in
 * src/assets/fonts (see src/fonts.css) and every other asset ships inside the
 * build. A CDN <link>, an @import or a url() pointing at a host silently brings
 * the dependency back, and the app ends up with fallback fonts or no UI at all
 * the moment the device is offline. This check runs with the other verification
 * scripts, so it cannot slip through unnoticed.
 *
 * CommonJS on purpose: the check must run even where the installed Node cannot
 * execute the ESM build tooling.
 *
 * Usage: node scripts/check-remote-assets.cjs
 */
const { readFileSync, readdirSync, statSync } = require('fs');
const { dirname, join, relative } = require('path');

const ROOT = join(__dirname, '..');

/** Directories that never contain shipped source (or hold generated copies). */
const SKIPPED_DIRS = [
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'release',
  'android',
  'ios',
  'out',
];

/** Where stylesheets and the document shell can live. */
const SCAN_ROOTS = ['src', 'public'];
const SCAN_EXTENSIONS = ['.css'];
/** Files that are always checked even though they are not CSS. */
const ALWAYS_SCANNED = ['index.html'];

/**
 * Any absolute or protocol-relative URL. `//host.tld` matches too: it is just a
 * remote fetch with the scheme filled in by the browser.
 */
const REMOTE_URL_SOURCE = "(?:https?:)?\\/\\/[a-z0-9-]+(?:\\.[a-z0-9-]+)+(?::\\d+)?[^\\s\"'()]*";

/**
 * XML namespace declarations name a vocabulary and are never fetched, so they
 * are the only URLs allowed to look remote.
 */
const ALLOWED = [/^https?:\/\/www\.w3\.org\//i];

function collectStylesheets(dir, files) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (error) {
    return files;
  }
  for (const name of entries) {
    if (name === '.' || SKIPPED_DIRS.indexOf(name) !== -1) continue;
    const fullPath = join(dir, name);
    let stats;
    try {
      stats = statSync(fullPath);
    } catch (error) {
      continue;
    }
    if (stats.isDirectory()) {
      collectStylesheets(fullPath, files);
      continue;
    }
    if (stats.isFile() && SCAN_EXTENSIONS.indexOf(name.slice(name.lastIndexOf('.'))) !== -1) {
      files.push(fullPath);
    }
  }
  return files;
}

function collectScannedFiles() {
  const files = [];
  for (const name of ALWAYS_SCANNED) {
    const fullPath = join(ROOT, name);
    try {
      if (statSync(fullPath).isFile()) files.push(fullPath);
    } catch (error) {
      // index.html missing: nothing to scan, the build would fail anyway.
    }
  }
  for (const dir of SCAN_ROOTS) {
    collectStylesheets(join(ROOT, dir), files);
  }
  return files;
}

/** Every remote reference in `content`, with the line it sits on. */
function findRemoteReferences(content) {
  const found = [];
  const lineStarts = [0];
  for (let index = 0; index < content.length; index++) {
    if (content[index] === '\n') lineStarts.push(index + 1);
  }

  const pattern = new RegExp(REMOTE_URL_SOURCE, 'gi');
  let match;
  while ((match = pattern.exec(content)) !== null) {
    const url = match[0];
    if (ALLOWED.some(function (allowed) { return allowed.test(url); })) continue;

    const offset = typeof match.index === 'number' ? match.index : 0;
    let line = 1;
    for (let index = 0; index < lineStarts.length; index++) {
      if (lineStarts[index] <= offset) line = index + 1;
    }
    const lineEnd = content.indexOf('\n', offset);
    const lineText = content
      .slice(lineStarts[line - 1], lineEnd === -1 ? content.length : lineEnd)
      .trim();
    found.push({ url: url, line: line, lineText: lineText });
  }
  return found;
}

function main() {
  const files = collectScannedFiles();
  const violations = [];

  for (const file of files) {
    let content;
    try {
      content = readFileSync(file, 'utf8');
    } catch (error) {
      continue;
    }
    const references = findRemoteReferences(content);
    for (const reference of references) {
      violations.push({
        file: relative(ROOT, file),
        url: reference.url,
        line: reference.line,
        lineText: reference.lineText,
      });
    }
  }

  if (violations.length === 0) {
    console.log('OK: ' + files.length + ' archivos (index.html y CSS) sin hosts remotos.');
    return;
  }

  for (const violation of violations) {
    console.error('');
    console.error(violation.file + ':' + violation.line + '  ' + violation.url);
    console.error('  ' + violation.lineText.slice(0, 140));
  }
  console.error('');
  console.error('ERROR: ' + violations.length + ' referencia(s) a hosts remotos en index.html o CSS.');
  console.error('  Empaqueta el recurso en el repo (por ejemplo src/assets/fonts y src/fonts.css)');
  console.error('  en vez de cargarlo de una CDN: la app tiene que funcionar sin conexion.');
  process.exitCode = 1;
}

module.exports = { collectScannedFiles: collectScannedFiles, findRemoteReferences: findRemoteReferences };

if (require.main === module) {
  main();
}
