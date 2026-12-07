import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { projectRoot } from './versionFixture';

/**
 * check-release is the last guard before the feed is pushed, and it ends by
 * downloading the asset the feed points at. The cases here stop before that
 * request: whether the URL names the tag the feed announces is decided from the
 * feed alone, which is also what makes it testable without a published release.
 */
const SHA = 'a'.repeat(64);
const REPO = 'https://github.com/earenbaz80/monolith-hi-fi/releases/download';

const roots: string[] = [];

function feedFixture(overrides: { version?: string | null; url?: string; sha?: string } = {}): string {
  const { version = '1.0.4', url = `${REPO}/v1.0.4/app-release.apk`, sha = SHA } = overrides;
  const root = mkdtempSync(join(tmpdir(), 'release-fixture-'));
  roots.push(root);
  mkdirSync(join(root, 'public'), { recursive: true });
  const feed = {
    ...(version === null ? {} : { version }),
    releaseDate: '2026-12-07',
    notes: 'Notas de la version.',
    android: { versionCode: 6, downloadUrl: url, sha256: sha },
  };
  writeFileSync(join(root, 'public/version.json'), `${JSON.stringify(feed, null, 2)}\n`);
  return root;
}

function runRelease(root: string): { status: number | null; stdout: string; stderr: string } {
  const env = { ...process.env };
  delete env.CHECK_RELEASE_ROOT;
  env.CHECK_RELEASE_ROOT = root;

  const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'check-release.mjs')], {
    cwd: projectRoot,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('check-release', () => {
  it('fails when the feed announces 1.0.4 and the URL still points at 1.0.3', () => {
    const { status, stderr } = runRelease(feedFixture({ url: `${REPO}/v1.0.3/app-release.apk` }));

    expect(status).toBe(1);
    expect(stderr).toContain('la URL no apunta al tag v1.0.4');
    expect(stderr).toContain('/releases/download/v1.0.3/app-release.apk');
    expect(stderr).toContain('ofrece el asset de otro release');
    // The mismatch is decided from the feed: no download is attempted.
    expect(stderr).not.toContain('no se pudo descargar');
  });

  it('fails on a draft asset path, which is not the published tag', () => {
    const { status, stderr } = runRelease(
      feedFixture({ url: `${REPO}/untagged-2159877a14f60ae15cea/app-release.apk` }),
    );

    expect(status).toBe(1);
    expect(stderr).toContain('no apunta al tag v1.0.4');
  });

  it('does not accept a longer tag that starts with the version', () => {
    const { status, stderr } = runRelease(feedFixture({ url: `${REPO}/v1.0.40/app-release.apk` }));

    expect(status).toBe(1);
    expect(stderr).toContain('no apunta al tag v1.0.4');
    expect(stderr).toContain('/v1.0.40/');
  });

  it('fails when the feed has no version to compare the URL with', () => {
    const { status, stderr } = runRelease(feedFixture({ version: null }));

    expect(status).toBe(1);
    expect(stderr).toContain('el feed no trae version');
  });

  it('gets past the URL guard when the tag matches, and stops at the digest', () => {
    // A matching URL, with a sha the guard cannot accept: reaching the sha
    // message is what proves the tag rule let this feed through.
    const { status, stderr } = runRelease(feedFixture({ sha: 'nope' }));

    expect(status).toBe(1);
    expect(stderr).toContain('el feed no trae un sha256 valido');
    expect(stderr).not.toContain('no apunta al tag');
  });
});
