#!/usr/bin/env node
/**
 * Fails when the version sources disagree with each other.
 *
 * The version is written in five places: package.json, src/config/appInfo.ts,
 * public/version.json, android/app/build.gradle and the iOS project. Nothing
 * derives one from another, so bumping four of them and forgetting the fifth
 * ships an app whose About screen, update feed and store metadata disagree.
 * Android takes versionName/versionCode from Gradle and iOS takes
 * CFBundleShortVersionString/CFBundleVersion from MARKETING_VERSION and
 * CURRENT_PROJECT_VERSION in project.pbxproj (see ios/App/App/Info.plist), and
 * there is no separate archive workflow that injects them, so those backups are
 * the real source at archiving time and are checked like the rest.
 *
 * Every occurrence inside the pbxproj is checked, not just the first: Debug and
 * Release each carry their own copy, and fixing only one leaves a build that
 * reports a different version depending on the configuration.
 *
 * Run through scripts/run-node.sh, which picks a Node >= 20 or bun: the system
 * node here is v10 and cannot execute this ESM file.
 *
 * Usage: node scripts/check-versions.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const problems = [];

/** Reads a project file, reporting a missing one instead of throwing. */
function read(relPath) {
  try {
    return readFileSync(join(ROOT, relPath), 'utf8');
  } catch (error) {
    problems.push(`${relPath}: cannot be read (${error.code || error.message})`);
    return null;
  }
}

/** Returns the first capture group, or records that the value is gone. */
function first(source, text, pattern, what) {
  if (text === null) return null;
  const found = text.match(pattern);
  if (!found) {
    problems.push(`${source}: ${what} not found (expected to match ${pattern})`);
    return null;
  }
  return found[1].trim();
}

/** Returns every capture group; an empty list is a failure, not a pass. */
function all(source, text, pattern, what) {
  if (text === null) return [];
  const values = [...text.matchAll(pattern)].map((m) => m[1].trim());
  if (values.length === 0) {
    problems.push(`${source}: ${what} not found (expected to match ${pattern})`);
  }
  return values;
}

function parseJson(relPath) {
  const text = read(relPath);
  if (text === null) return {};
  try {
    return JSON.parse(text);
  } catch (error) {
    problems.push(`${relPath}: invalid JSON (${error.message})`);
    return {};
  }
}

const packageJson = parseJson('package.json');
const updateFeed = parseJson('public/version.json');
const appInfo = read('src/config/appInfo.ts');
const gradle = read('android/app/build.gradle');
const pbxproj = read('ios/App/App.xcodeproj/project.pbxproj');

/** Marketing version: what the user sees and what stores publish. */
const versions = [
  ['package.json', packageJson.version || null],
  [
    'src/config/appInfo.ts',
    first('src/config/appInfo.ts', appInfo, /APP_VERSION\s*=\s*'([^']+)'/, 'APP_VERSION'),
  ],
  ['public/version.json', updateFeed.version || null],
  [
    'android/app/build.gradle',
    first('android/app/build.gradle', gradle, /versionName\s+"([^"]+)"/, 'versionName'),
  ],
];

// Two configurations (Debug and Release) each set MARKETING_VERSION.
all(
  'ios/App/App.xcodeproj/project.pbxproj',
  pbxproj,
  /MARKETING_VERSION\s*=\s*([^;]+);/g,
  'MARKETING_VERSION',
).forEach((value, index) => versions.push([`pbxproj MARKETING_VERSION #${index + 1}`, value]));

/** Build number: must grow with every store upload, and matches per platform. */
const builds = [
  [
    'android/app/build.gradle',
    first('android/app/build.gradle', gradle, /versionCode\s+(\d+)/, 'versionCode'),
  ],
];

all(
  'ios/App/App.xcodeproj/project.pbxproj',
  pbxproj,
  /CURRENT_PROJECT_VERSION\s*=\s*([^;]+);/g,
  'CURRENT_PROJECT_VERSION',
).forEach((value, index) => builds.push([`pbxproj CURRENT_PROJECT_VERSION #${index + 1}`, value]));

/**
 * Echoes the values and records one problem per field whose values disagree.
 * `numeric` compares build numbers as numbers so "02" and "2" do not differ.
 */
function compare(label, entries, numeric) {
  const known = entries.filter(([, value]) => value !== null && value !== undefined);
  for (const [source, value] of known) {
    console.log(`${label.padEnd(8)} ${String(value).padEnd(10)} ${source}`);
  }
  const normalize = (value) => {
    if (!numeric) return String(value);
    const number = Number(value);
    return Number.isFinite(number) ? number : String(value);
  };
  const distinct = new Set(known.map(([, value]) => normalize(value)));
  if (distinct.size > 1) {
    problems.push(
      `${label}: sources disagree -> ${known.map(([s, v]) => `${s}=${v}`).join(', ')}`,
    );
  }
  return [...distinct];
}

const versionValues = compare('version', versions, false);
compare('build', builds, true);

if (problems.length > 0) {
  console.error('\nFAILED: the version sources are not consistent.');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('\nUpdate every source to the same value (see scripts/check-versions.mjs).');
  process.exit(1);
}

console.log(`\nOK: version ${versionValues[0]} in ${versions.length} sources, build number consistent.`);
