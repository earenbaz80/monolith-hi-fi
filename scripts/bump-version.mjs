#!/usr/bin/env node
/**
 * Bumps the app version everywhere it is written, in one step.
 *
 * The version lives in five places (package.json, src/config/appInfo.ts,
 * public/version.json, android/app/build.gradle and MARKETING_VERSION /
 * CURRENT_PROJECT_VERSION in ios/App/App.xcodeproj/project.pbxproj) and nothing
 * derives one from another. This script writes all of them and then runs
 * scripts/check-versions.mjs, so a release no longer depends on remembering the
 * fifth file: the checker confirms the result instead of being the only guard.
 *
 * The build number defaults to the current one plus one, which is what both
 * stores require on every upload; --build overrides it. releaseDate in
 * version.json defaults to today. The release notes are required (--notes or
 * --notes-file): leaving the previous version's text there is exactly the bug
 * this script exists to prevent, and they are what the update feed shows.
 *
 * Usage:
 *   npm run version:bump -- 1.0.2 --notes "Icono nuevo y arranque sin parpadeo"
 *   npm run version:bump -- 1.0.2 --notes-file docs/notes-1.0.2.md
 *   npm run version:bump -- 1.0.2 --notes "..." --build 3
 *   npm run version:bump -- 1.0.2 --notes "..." --date 2026-12-01
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isValidBuild, isValidVersion } from './version-rules.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
// BUMP_VERSION_ROOT lets the tests point the bump at a fixture tree; without it
// the script writes this repository, which is what a release does.
const ROOT = process.env.BUMP_VERSION_ROOT ?? join(SCRIPT_DIR, '..');
const GRADLE = 'android/app/build.gradle';
const PBXPROJ = 'ios/App/App.xcodeproj/project.pbxproj';
// Where the APK release lives: the feed points the installed app at it.
const REPO = 'earenbaz80/monolith-hi-fi';

const problems = [];
const report = [];

/**
 * Parses `--build N`, `--date YYYY-MM-DD`, `--notes TEXT` and
 * `--notes-file PATH`; the first bare word is the version.
 */
function parseArgs(argv) {
  const options = { version: null, build: null, date: null, notes: null, notesFile: null };
  const valued = ['--build', '--date', '--notes', '--notes-file'];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (valued.includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined) {
        problems.push(`${arg} needs a value`);
        continue;
      }
      options[arg === '--notes-file' ? 'notesFile' : arg.slice(2)] = value;
      index += 1;
    } else if (arg.startsWith('-')) {
      problems.push(`unknown option ${arg}`);
    } else if (options.version === null) {
      options.version = arg;
    } else {
      problems.push(`unexpected argument ${arg}`);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));

if (!options.version) {
  console.error(
    'usage: npm run version:bump -- <MAJOR.MINOR.PATCH> (--notes TEXT | --notes-file PATH)' +
      ' [--build N] [--date YYYY-MM-DD]',
  );
  process.exit(2);
}
if (!isValidVersion(options.version)) {
  problems.push(`"${options.version}" is not a MAJOR.MINOR.PATCH semantic version (e.g. 1.0.2)`);
}
if (options.build !== null && !isValidBuild(options.build)) {
  problems.push(`--build "${options.build}" must be an integer >= 1 (e.g. 3)`);
}
if (options.date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(options.date)) {
  problems.push(`--date "${options.date}" must be YYYY-MM-DD (e.g. 2026-12-01)`);
}

// The release notes are required: leaving them out is how a release ships with
// the previous version's text still in version.json, which the update feed shows.
if (options.notes !== null && options.notesFile !== null) {
  problems.push('pass either --notes or --notes-file, not both');
}
if (options.notes === null && options.notesFile === null) {
  problems.push('the release notes are required: pass --notes "..." or --notes-file path/to/notes.md');
}

let notes = options.notes;
if (options.notesFile !== null) {
  try {
    notes = readFileSync(resolve(options.notesFile), 'utf8');
  } catch (error) {
    problems.push(`--notes-file "${options.notesFile}" cannot be read (${error.code || error.message})`);
    notes = null;
  }
}
// A Markdown file reads better in version.json than a run of spaces and blank lines.
if (typeof notes === 'string') notes = notes.replace(/\s+/g, ' ').trim();
if (options.notesFile !== null && notes === '') {
  problems.push(`--notes-file "${options.notesFile}" is empty`);
}
if (options.notes !== null && options.notes.trim() === '') {
  problems.push('--notes is empty');
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`error: ${problem}`);
  process.exit(2);
}

const version = options.version.trim();
const date = options.date ?? new Date().toISOString().slice(0, 10);

/** Files are read once and written once, after every edit was applied. */
const files = new Map();
const read = (file) => {
  if (!files.has(file)) files.set(file, readFileSync(join(ROOT, file), 'utf8'));
  return files.get(file);
};

/**
 * Replaces every match of `pattern` (group 1 the prefix, group 2 the old value)
 * and records the old values. `toNew(prefix, old)` returns the new value in the
 * file's own syntax. A pattern that no longer matches is an error, not a silent
 * no-op: a renamed key would otherwise leave a file on the old version.
 */
function replace(file, pattern, toNew, label, { all = false } = {}) {
  const text = read(file);
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const regex = new RegExp(pattern.source, flags);
  const matches = [...text.matchAll(regex)];
  if (matches.length === 0) {
    problems.push(`${file}: ${label} not found (expected to match ${pattern})`);
    return;
  }
  if (!all && matches.length > 1) {
    problems.push(`${file}: ${label} matched ${matches.length} times, expected 1`);
    return;
  }
  const olds = [...new Set(matches.map((match) => match[2].trim()))];
  const [full, prefix, old] = matches[0];
  const next = toNew(prefix, old).slice(prefix.length).trim();
  files.set(file, text.replace(regex, (_, matchPrefix, matchOld) => toNew(matchPrefix, matchOld)));
  report.push(`${file.padEnd(34)} ${label.padEnd(23)} ${olds.join(', ').padEnd(8)} -> ${next}`);
  void full;
}

/**
 * version.json is written as JSON, not by pattern: the notes are free text, and
 * only a JSON writer escapes quotes, backslashes and accents correctly. The
 * 2-space style and the trailing newline match the file as it is committed.
 */
function updateUpdateFeed(file, next) {
  let feed;
  try {
    feed = JSON.parse(read(file));
  } catch (error) {
    problems.push(`${file}: invalid JSON (${error.message})`);
    return;
  }
  const before = { version: feed.version, releaseDate: feed.releaseDate, notes: feed.notes };
  feed.version = next.version;
  feed.releaseDate = next.date;
  feed.notes = next.notes;
  // The Android block is what the installed APK reads: the build number decides
  // whether there is an update and the URL is where the installer sends people.
  // sha256 cannot be known before the APK is built, so an old value is dropped
  // instead of describing the previous file.
  feed.android = {
    versionCode: Number(next.build),
    downloadUrl: `https://github.com/${REPO}/releases/download/v${next.version}/app-release.apk`,
  };
  files.set(file, `${JSON.stringify(feed, null, 2)}\n`);

  const pad = (value) => String(value ?? '').padEnd(10);
  report.push(`${file.padEnd(34)} ${'version'.padEnd(23)} ${pad(before.version)} -> ${next.version}`);
  report.push(`${file.padEnd(34)} ${'releaseDate'.padEnd(23)} ${pad(before.releaseDate)} -> ${next.date}`);
  report.push(
    `${file.padEnd(34)} ${'notes'.padEnd(23)} ${pad(before.notes === undefined ? '(none)' : '(anteriores)')} -> ${next.notes.length} caracteres`,
  );
  report.push(
    `${file.padEnd(34)} ${'android'.padEnd(23)} ${pad('(borrado)')} -> versionCode ${next.build}, APK de v${next.version}`,
  );
}

const currentBuild = Number((read(GRADLE).match(/versionCode\s+(\d+)/) ?? [])[1] ?? 0);
const build = options.build ?? String(currentBuild + 1);
if (options.build === null && !isValidBuild(build)) {
  problems.push(`the next build number (${build}) is not valid; pass --build explicitly`);
}

replace('package.json', /("version":\s*)"([^"]+)"/, (p) => `${p}"${version}"`, 'version');
replace('src/config/appInfo.ts', /(APP_VERSION\s*=\s*)'([^']+)'/, (p) => `${p}'${version}'`, 'APP_VERSION');
updateUpdateFeed('public/version.json', { version, date, notes, build });
replace(GRADLE, /(versionName\s+)"([^"]+)"/, (p) => `${p}"${version}"`, 'versionName');
replace(GRADLE, /(versionCode\s+)(\d+)/, (p) => `${p}${build}`, 'versionCode');
replace(PBXPROJ, /(MARKETING_VERSION\s*=\s*)([^;]+);/, (p) => `${p}${version};`, 'MARKETING_VERSION', { all: true });
replace(PBXPROJ, /(CURRENT_PROJECT_VERSION\s*=\s*)([^;]+);/, (p) => `${p}${build};`, 'CURRENT_PROJECT_VERSION', { all: true });

if (problems.length > 0) {
  console.error('\nNothing was written:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

for (const [file, text] of files) writeFileSync(join(ROOT, file), text);

console.log(report.join('\n'));
console.log('\nWritten. Checking the result with scripts/check-versions.mjs:');

try {
  // process.execPath is already a runtime that can run this file, so the check
  // runs on the same one; CHECK_VERSIONS_ROOT keeps it looking at the same tree.
  execFileSync(process.execPath, [join(SCRIPT_DIR, 'check-versions.mjs')], {
    cwd: ROOT,
    env: { ...process.env, CHECK_VERSIONS_ROOT: ROOT },
    stdio: 'inherit',
  });
} catch {
  console.error('\nThe bump produced a state the checker rejects; review the files above.');
  process.exit(1);
}

// The closing steps, with this release's numbers already filled in: copying them
// by hand from the README is where a tag ends up saying the previous version.
console.log(`\nNotes for ${version} written to public/version.json; give them one read before committing.
The android block carries versionCode ${build} and the release download URL; sha256 stays
empty until the APK is signed: add it to public/version.json, publish the APK as a release
(verify its digest, then take it out of draft) and run check:release before pushing main,
the copy the feed is served from.
Then:

  bun run verify
  bun run cap:sync
  git add package.json public/version.json src/config/appInfo.ts android/app/build.gradle ios/App/App.xcodeproj/project.pbxproj
  git commit -m "chore(release): ${version}"
  bun run version:tag                   # tag anotado v${version} en HEAD, sin empujarlo
  git push origin refs/tags/v${version}
  git push origin main                  # recien despues de publicar y pasar check:release

Equivalent to, if you prefer the raw commands:

  git tag -a v${version} -m "Monolith Hi-Fi ${version}"
  git push origin refs/tags/v${version}`);
