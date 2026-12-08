import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { projectRoot } from './versionFixture';

/**
 * set-build records a built APK in the three places that describe it: the feed
 * (sha, size and the notes flattened from the doc), the sha256 line of the
 * release-note doc, and the runbook's table and references.
 *
 * The APK has to be a real file because the script hashes it, and the version it
 * validates comes from output-metadata.json, which is what Gradle writes next to
 * the build. Every case runs the real script against a throwaway tree.
 */
const OLD_SHA = '1'.repeat(64);
const OLD_SIZE = 4_234_916;
const APK = 'android/app/build/outputs/apk/release/app-release.apk';
const FEED = 'public/version.json';
const DOC = 'docs/release-notes-1.0.4-android.md';
const RUNBOOK = 'docs/release-1.0.4-publish.md';

const grouped = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const abbreviated = (sha: string) => `${sha.slice(0, 8)}…${sha.slice(-5)}`;
const flattened = (doc: string) =>
  doc
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');

const docFixture = (sha: string, size: number) =>
  [
    'Titulo de la version.',
    '',
    '**Seccion**',
    '- Una vineta.',
    '',
    `- sha256: \`${sha}\` (${grouped(size)} bytes)`,
    '',
  ].join('\n');

const runbookFixture = (sha: string, size: number) =>
  [
    '# Publicar el 1.0.4',
    '',
    '| | |',
    '|---|---|',
    `| bytes | ${grouped(size)} |`,
    `| sha256 | \`${sha}\` |`,
    '',
    `El asset ya subido (\`sha256:${abbreviated(sha)}\`, ${grouped(size)} bytes) coincide.`,
    '',
  ].join('\n');

type FixtureOptions = {
  versionName?: string;
  versionCode?: number;
  withApk?: boolean;
  withMetadata?: boolean;
  doc?: string;
  runbook?: string;
};

function createFixture(options: FixtureOptions = {}): {
  root: string;
  apkPath: string;
  sha: string;
  size: number;
} {
  const {
    versionName = '1.0.4',
    versionCode = 6,
    withApk = true,
    withMetadata = true,
    doc = docFixture(OLD_SHA, OLD_SIZE),
    runbook = runbookFixture(OLD_SHA, OLD_SIZE),
  } = options;
  const root = mkdtempSync(join(tmpdir(), 'set-build-fixture-'));
  roots.push(root);

  const write = (relativePath: string, contents: string | Buffer) => {
    const target = join(root, relativePath);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, contents);
  };

  const apkPath = join(root, APK);
  const bytes = Buffer.from('apk de prueba para set-build\n');
  if (withApk) write(APK, bytes);
  if (withMetadata) {
    write(
      'android/app/build/outputs/apk/release/output-metadata.json',
      `${JSON.stringify(
        {
          version: 3,
          artifactType: { type: 'APK', kind: 'Directory' },
          applicationId: 'com.monolith.hifi',
          variantName: 'release',
          elements: [
            {
              type: 'SINGLE',
              versionCode,
              versionName,
              outputFile: 'app-release.apk',
            },
          ],
          elementType: 'File',
        },
        null,
        2,
      )}\n`,
    );
  }

  write(
    FEED,
    `${JSON.stringify(
      {
        version: '1.0.4',
        releaseDate: '2026-12-07',
        notes: 'Notas del build anterior.',
        android: {
          versionCode: 6,
          downloadUrl: 'https://github.com/earenbaz80/monolith-hi-fi/releases/download/v1.0.4/app-release.apk',
          sha256: OLD_SHA,
          size: OLD_SIZE,
        },
      },
      null,
      2,
    )}\n`,
  );
  write(DOC, doc);
  write(RUNBOOK, runbook);

  return {
    root,
    apkPath,
    sha: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
  };
}

const roots: string[] = [];

function runSetBuild(
  root: string,
  args: string[] = [],
): { status: number | null; stdout: string; stderr: string } {
  const env = { ...process.env };
  delete env.SET_BUILD_ROOT;
  env.SET_BUILD_ROOT = root;
  const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'set-build.mjs'), ...args], {
    cwd: projectRoot,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Every file the script may write, as the test sees it after a run. */
function snapshot(root: string): Record<string, string> {
  return Object.fromEntries(
    [FEED, DOC, RUNBOOK].map((file) => [file, readFileSync(join(root, file), 'utf8')]),
  );
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('set-build', () => {
  it('writes the apk sha, size and flattened notes into the feed', () => {
    const { root, sha, size } = createFixture();
    const { status } = runSetBuild(root);

    const feed = JSON.parse(readFileSync(join(root, FEED), 'utf8'));
    expect(status).toBe(0);
    expect(feed.android.sha256).toBe(sha);
    expect(feed.android.size).toBe(size);
    expect(feed.notes).toBe(flattened(readFileSync(join(root, DOC), 'utf8')));
    expect(feed.notes).not.toBe('Notas del build anterior.');
  });

  it('leaves the version, the build number and the URL of the feed alone', () => {
    const { root } = createFixture();
    const before = JSON.parse(readFileSync(join(root, FEED), 'utf8'));
    runSetBuild(root);
    const after = JSON.parse(readFileSync(join(root, FEED), 'utf8'));

    expect(after.version).toBe(before.version);
    expect(after.android.versionCode).toBe(before.android.versionCode);
    expect(after.android.downloadUrl).toBe(before.android.downloadUrl);
  });

  it('rewrites the sha256 line of the notes doc with the grouped size', () => {
    const { root, sha, size } = createFixture();
    runSetBuild(root);
    const doc = readFileSync(join(root, DOC), 'utf8');

    expect(doc).toContain(`- sha256: \`${sha}\` (${grouped(size)} bytes)`);
    expect(doc).not.toContain(OLD_SHA);
    expect(doc).not.toContain(grouped(OLD_SIZE));
  });

  it('rewrites the runbook table and the references in prose', () => {
    const { root, sha, size } = createFixture();
    runSetBuild(root);
    const runbook = readFileSync(join(root, RUNBOOK), 'utf8');

    expect(runbook).toContain(`| bytes | ${grouped(size)} |`);
    expect(runbook).toContain(`| sha256 | \`${sha}\` |`);
    expect(runbook).toContain(`sha256:${abbreviated(sha)}`);
    expect(runbook).not.toContain(OLD_SHA);
    expect(runbook).not.toContain(abbreviated(OLD_SHA));
    expect(runbook).not.toContain(grouped(OLD_SIZE));
  });

  it('reports the three files it wrote', () => {
    const { root } = createFixture();
    const { stdout } = runSetBuild(root);

    expect(stdout).toContain('app-release.apk');
    expect(stdout).toContain(`${FEED.padEnd(38)} escrito`);
    expect(stdout).toContain(`${DOC.padEnd(38)} escrito`);
    expect(stdout).toContain(`${RUNBOOK.padEnd(38)} escrito`);
    expect(stdout).toContain('check:draft');
  });

  it('writes nothing the second time, when the build is already registered', () => {
    const { root } = createFixture();
    runSetBuild(root);
    const first = snapshot(root);
    const { status, stdout } = runSetBuild(root);

    expect(status).toBe(0);
    expect(snapshot(root)).toEqual(first);
    expect(stdout).toContain('sin cambios');
  });

  it('accepts the APK path as an argument', () => {
    const { root, apkPath, sha } = createFixture();
    const { status } = runSetBuild(root, [apkPath]);

    expect(status).toBe(0);
    expect(JSON.parse(readFileSync(join(root, FEED), 'utf8')).android.sha256).toBe(sha);
  });

  it('fails and writes nothing when the APK versionName is not the feed one', () => {
    const { root } = createFixture({ versionName: '1.0.5' });
    const before = snapshot(root);
    const { status, stderr } = runSetBuild(root);

    expect(status).toBe(1);
    expect(stderr).toContain('el APK dice versionName 1.0.5 y el feed 1.0.4');
    expect(snapshot(root)).toEqual(before);
  });

  it('fails and writes nothing when the APK versionCode is not the feed one', () => {
    const { root } = createFixture({ versionCode: 7 });
    const before = snapshot(root);
    const { status, stderr } = runSetBuild(root);

    expect(status).toBe(1);
    expect(stderr).toContain('versionCode 7');
    expect(snapshot(root)).toEqual(before);
  });

  it('fails when the APK has no output-metadata.json next to it', () => {
    const { root } = createFixture({ withMetadata: false });
    const before = snapshot(root);
    const { status, stderr } = runSetBuild(root);

    expect(status).toBe(1);
    expect(stderr).toContain('output-metadata.json');
    expect(snapshot(root)).toEqual(before);
  });

  it('fails when the APK is not there', () => {
    const { root, apkPath } = createFixture({ withApk: false });
    const { status, stderr } = runSetBuild(root);

    expect(status).toBe(1);
    expect(stderr).toContain('no se puede leer el APK');
    expect(stderr).toContain(apkPath);
  });

  it('fails when the notes doc has no sha256 line', () => {
    const { root } = createFixture({ doc: 'Titulo de la version.\n\n- Una vineta.\n' });
    const before = snapshot(root);
    const { status, stderr } = runSetBuild(root);

    expect(status).toBe(1);
    expect(stderr).toContain(`${DOC} no tiene la linea de sha256 y bytes`);
    expect(snapshot(root)).toEqual(before);
  });

  it('fails when the runbook has no table rows to fill', () => {
    const { root } = createFixture({ runbook: '# Publicar el 1.0.4\n' });
    const before = snapshot(root);
    const { status, stderr } = runSetBuild(root);

    expect(status).toBe(1);
    expect(stderr).toContain(`${RUNBOOK} no tiene las filas | bytes | y | sha256 |`);
    expect(snapshot(root)).toEqual(before);
  });
});
