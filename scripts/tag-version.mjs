#!/usr/bin/env node
/**
 * Creates the annotated release tag, with the version the sources already say.
 *
 * Tagging by hand is where a release goes wrong quietly: `v1.0.3` typed over a
 * `1.0.2` tree, or a tag created before the bump was committed (so it points at
 * the previous release) and only noticed once it is on the remote. This script
 * refuses both, and never pushes:
 *
 *   1. reads the version from scripts/check-versions.mjs, which also proves the
 *      five sources agree and are well formed;
 *   2. requires a clean working tree, because the tag must describe a commit and
 *      not the uncommitted state of the machine;
 *   3. requires HEAD to be exactly `origin/main`, so the tagged commit is the one
 *      the remote has — a tag on an unpushed commit is invisible to everyone
 *      else and cannot be fixed without rewriting history;
 *   4. creates `v<version>` with the message `Monolith Hi-Fi <version>`, pointing
 *      at HEAD, and verifies the result.
 *
 * The push is left to the caller: `git push origin refs/tags/v1.0.2`.
 *
 * Usage:
 *   npm run version:tag
 *   npm run version:tag -- --offline   # do not refresh origin/main first
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.TAG_VERSION_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

const offline = process.argv.includes('--offline');

// 1. The version comes from the sources, and the checker is what reads it: if the
// five files disagree or hold a malformed value, there is no tag to create.
let checkOutput;
try {
  checkOutput = execFileSync('sh', ['scripts/run-node.sh', 'scripts/check-versions.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
} catch {
  fail('scripts/check-versions.mjs failed; fix the version sources before tagging');
}
const found = checkOutput.match(/OK: version (\S+) in \d+ sources/);
if (!found) fail('could not read the version from the checker output');
const version = found[1];
const tagName = `v${version}`;
const message = `Monolith Hi-Fi ${version}`;

// 2. A tag describes a commit, not the working tree: uncommitted changes mean the
// bump or the release notes are not part of what would be tagged.
const dirty = git(['status', '--porcelain']);
if (dirty !== '') {
  fail(`the working tree is not clean; commit the release first:\n${dirty}`);
}

// 3. Tag only what the remote has. origin/main is refreshed first (best effort:
// being offline is not an error, but the stale ref is), then compared to HEAD.
if (!offline) {
  try {
    git(['fetch', '--quiet', 'origin', 'main']);
  } catch {
    console.warn('warning: could not refresh origin/main; comparing against the local ref');
  }
}
let remote;
try {
  remote = git(['rev-parse', '--verify', 'origin/main']);
} catch {
  fail('origin/main does not exist locally; fetch the remote first (or use --offline)');
}
const head = git(['rev-parse', 'HEAD']);
if (head !== remote) {
  fail(
    `HEAD (${head.slice(0, 7)}) is not origin/main (${remote.slice(0, 7)}); ` +
      'push or pull the release commit before tagging',
  );
}

const existing = git(['tag', '--list', tagName]);
if (existing !== '') {
  const target = git(['rev-list', '-n1', tagName]);
  fail(
    `tag ${tagName} already exists (${target.slice(0, 7)}); ` +
      `delete it with "git tag -d ${tagName}" only if it is wrong`,
  );
}

git(['tag', '-a', tagName, '-m', message, head]);

// 4. Confirm the tag that landed is the one intended, instead of trusting the command.
const target = git(['rev-list', '-n1', tagName]);
if (target !== head) fail(`tag ${tagName} points at ${target.slice(0, 7)}, expected ${head.slice(0, 7)}`);
if (git(['cat-file', '-t', tagName]) !== 'tag') fail(`${tagName} is not an annotated tag`);

console.log(`Created annotated tag ${tagName} -> ${head.slice(0, 7)} (${message})`);
console.log(`Not pushed. When ready: git push origin refs/tags/${tagName}`);
