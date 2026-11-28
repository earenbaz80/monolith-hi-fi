import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

/**
 * These tests run the real CLI against fixture trees: the point of
 * scripts/check-versions.mjs is its exit code in CI, so asserting the exit code
 * and the message is what covers the behaviour that matters.
 *
 * CHECK_VERSIONS_ROOT exists for this file alone; without it the check reads the
 * repository, which is how the first test covers the current release.
 */
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const script = join(projectRoot, 'scripts/check-versions.mjs');

type Fixture = {
  version?: string;
  build?: string;
  /** Per-file version overrides, to create a mismatch on purpose. */
  versions?: Partial<Record<SourceFile, string>>;
};

type SourceFile = 'package.json' | 'appInfo' | 'version.json' | 'gradle' | 'pbxproj';

function pbxproj(version: string, build: string): string {
  return [
    '/* Begin XCBuildConfiguration section */',
    '\t\tbuildSettings = {',
    `\t\t\t\tCURRENT_PROJECT_VERSION = ${build};`,
    `\t\t\t\tMARKETING_VERSION = ${version};`,
    '\t\t};',
    '\t\tname = Debug;',
    '\t\tbuildSettings = {',
    `\t\t\t\tCURRENT_PROJECT_VERSION = ${build};`,
    `\t\t\t\tMARKETING_VERSION = ${version};`,
    '\t\t};',
    '\t\tname = Release;',
    '/* End XCBuildConfiguration section */',
  ].join('\n');
}

/** Writes a complete, self-consistent fixture tree and returns its directory. */
function createFixture({ version = '1.0.1', build = '2', versions = {} }: Fixture = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'check-versions-'));
  const fileVersion = (file: SourceFile) => versions[file] ?? version;

  const write = (relativePath: string, contents: string) => {
    const target = join(root, relativePath);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, contents);
  };

  write('package.json', `{\n  "name": "fixture",\n  "version": "${fileVersion('package.json')}"\n}\n`);
  write(
    'src/config/appInfo.ts',
    `export const APP_NAME = 'Fixture';\nexport const APP_VERSION = '${fileVersion('appInfo')}';\n`,
  );
  write(
    'public/version.json',
    `{\n  "version": "${fileVersion('version.json')}",\n  "releaseDate": "2026-11-28",\n  "notes": ""\n}\n`,
  );
  write(
    'android/app/build.gradle',
    [
      'android {',
      '    defaultConfig {',
      `        versionCode ${build}`,
      `        versionName "${fileVersion('gradle')}"`,
      '    }',
      '}',
      '',
    ].join('\n'),
  );
  write(
    'ios/App/App.xcodeproj/project.pbxproj',
    `${pbxproj(fileVersion('pbxproj'), build)}\n`,
  );

  return root;
}

function runCheck(root?: string) {
  const env = { ...process.env };
  if (root) env.CHECK_VERSIONS_ROOT = root;
  else delete env.CHECK_VERSIONS_ROOT;

  // process.execPath is whatever runs the tests (Node in CI, bun locally), the
  // same runtime scripts/run-node.sh picks for the verify chain.
  const result = spawnSync(process.execPath, [script], { cwd: projectRoot, env, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const fixtures: string[] = [];
function fixture(options?: Fixture): string {
  const root = createFixture(options);
  fixtures.push(root);
  return root;
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('check-versions', () => {
  it('passes on the current state of the repository', () => {
    const { status, stdout } = runCheck();

    expect(status).toBe(0);
    expect(stdout).toContain('OK: version');
    expect(stdout).toContain('build number a positive integer');
  });

  it('passes on a consistent fixture', () => {
    const { status, stdout } = runCheck(fixture());

    expect(status).toBe(0);
    expect(stdout).toContain('version  1.0.1');
  });

  it('rejects "banana" even when every source agrees on it', () => {
    const { status, stderr } = runCheck(fixture({ version: 'banana' }));

    expect(status).toBe(1);
    expect(stderr).toContain('malformed value "banana"');
    expect(stderr).toContain('expected MAJOR.MINOR.PATCH');
    // Agreeing on a malformed value is not a pass: it must not report a mismatch.
    expect(stderr).not.toContain('sources disagree');
  });

  it('rejects "1.0.1.0" even when every source agrees on it', () => {
    const { status, stderr } = runCheck(fixture({ version: '1.0.1.0' }));

    expect(status).toBe(1);
    expect(stderr).toContain('malformed value "1.0.1.0"');
  });

  it('rejects a build number of 0', () => {
    const { status, stderr } = runCheck(fixture({ build: '0' }));

    expect(status).toBe(1);
    expect(stderr).toContain('malformed value "0"');
    expect(stderr).toContain('expected an integer >= 1');
  });

  it('fails when one source is out of line', () => {
    const { status, stderr } = runCheck(fixture({ versions: { 'version.json': '1.0.2' } }));

    expect(status).toBe(1);
    expect(stderr).toContain('version: sources disagree');
    expect(stderr).toContain('public/version.json=1.0.2');
    expect(stderr).toContain('package.json=1.0.1');
  });

  it('fails when the iOS project keeps the old version', () => {
    const { status, stderr } = runCheck(fixture({ versions: { pbxproj: '1.0.1' }, version: '1.0.2' }));

    expect(status).toBe(1);
    expect(stderr).toContain('MARKETING_VERSION');
    expect(stderr).toContain('1.0.1');
  });

  it('reports a source it cannot read instead of skipping it', () => {
    const root = fixture();
    rmSync(join(root, 'public/version.json'));
    const { status, stderr } = runCheck(root);

    expect(status).toBe(1);
    expect(stderr).toContain('public/version.json: cannot be read');
  });
});
