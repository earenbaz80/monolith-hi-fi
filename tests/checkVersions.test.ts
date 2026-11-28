import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createVersionFixture, runVersionScript } from './versionFixture';

/**
 * These tests run the real CLI against fixture trees: the point of
 * scripts/check-versions.mjs is its exit code in CI, so asserting the exit code
 * and the message is what covers the behaviour that matters.
 *
 * Without a fixture root the check reads the repository, which is how the first
 * test covers the current release.
 */
const fixtures: string[] = [];
function fixture(options?: Parameters<typeof createVersionFixture>[0]): string {
  const root = createVersionFixture(options);
  fixtures.push(root);
  return root;
}
const runCheck = (root?: string) => runVersionScript('check-versions.mjs', [], root);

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
