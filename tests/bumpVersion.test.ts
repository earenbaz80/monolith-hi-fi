import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createVersionFixture, runVersionScript } from './versionFixture';

/**
 * scripts/bump-version.mjs is the one script that writes, and it already
 * corrupted five files once when the replacement callback was wired wrong. These
 * tests read the files back from a fixture tree, so "wrote garbage" and "wrote
 * nothing" are both failures, not just a non-zero exit code.
 */
const SOURCES = [
  'package.json',
  'src/config/appInfo.ts',
  'public/version.json',
  'android/app/build.gradle',
  'ios/App/App.xcodeproj/project.pbxproj',
] as const;

const fixtures: string[] = [];
function fixture(options?: Parameters<typeof createVersionFixture>[0]): string {
  const root = createVersionFixture(options);
  fixtures.push(root);
  return root;
}
const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');
const snapshot = (root: string) => SOURCES.map((file) => read(root, file));
const runBump = (args: string[], root: string) => runVersionScript('bump-version.mjs', args, root);

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('bump-version', () => {
  it('writes the five sources, the notes and the next build number', () => {
    const root = fixture();
    const { status, stdout } = runBump(
      ['1.0.2', '--notes', 'Icono nuevo y arranque sin parpadeo', '--date', '2026-12-01'],
      root,
    );

    expect(status).toBe(0);
    expect(stdout).toContain('OK: version 1.0.2 in 6 sources');

    expect(JSON.parse(read(root, 'package.json')).version).toBe('1.0.2');
    expect(read(root, 'src/config/appInfo.ts')).toContain("APP_VERSION = '1.0.2'");

    const feed = JSON.parse(read(root, 'public/version.json'));
    expect(feed.version).toBe('1.0.2');
    expect(feed.releaseDate).toBe('2026-12-01');
    expect(feed.notes).toBe('Icono nuevo y arranque sin parpadeo');

    const gradle = read(root, 'android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.2"');
    // The fixture ships build 2, so the default is 3.
    expect(gradle).toContain('versionCode 3');

    const project = read(root, 'ios/App/App.xcodeproj/project.pbxproj');
    expect(project.match(/MARKETING_VERSION = 1\.0\.2;/g)).toHaveLength(2);
    expect(project.match(/CURRENT_PROJECT_VERSION = 3;/g)).toHaveLength(2);
    // Nothing from the old version survives in any source.
    for (const file of SOURCES) expect(read(root, file)).not.toContain('1.0.1');
  });

  it('honours --build instead of incrementing', () => {
    const root = fixture();
    const { status } = runBump(['1.0.2', '--notes', 'notas', '--build', '9'], root);

    expect(status).toBe(0);
    expect(read(root, 'android/app/build.gradle')).toContain('versionCode 9');
    const project = read(root, 'ios/App/App.xcodeproj/project.pbxproj');
    expect(project.match(/CURRENT_PROJECT_VERSION = 9;/g)).toHaveLength(2);
  });

  it('reads the notes from a file and flattens them to one line', () => {
    const root = fixture();
    const notes = join(root, 'notes.md');
    writeFileSync(notes, 'Primera linea.\n\nSegunda   con    espacios.\n');

    const { status } = runBump(['1.0.2', '--notes-file', notes], root);

    expect(status).toBe(0);
    expect(JSON.parse(read(root, 'public/version.json')).notes).toBe(
      'Primera linea. Segunda con espacios.',
    );
  });

  it('rejects an invalid version without writing anything', () => {
    const root = fixture();
    const before = snapshot(root);

    const { status, stderr } = runBump(['banana', '--notes', 'notas'], root);

    expect(status).toBe(2);
    expect(stderr).toContain('not a MAJOR.MINOR.PATCH semantic version');
    expect(snapshot(root)).toEqual(before);
  });

  it('requires the release notes', () => {
    const root = fixture();
    const before = snapshot(root);

    const { status, stderr } = runBump(['1.0.2'], root);

    expect(status).toBe(2);
    expect(stderr).toContain('the release notes are required');
    expect(snapshot(root)).toEqual(before);
  });

  it('writes nothing when a pattern is gone from a source', () => {
    // A renamed key must abort the whole bump, not leave four files updated.
    const root = fixture({ omit: { pbxproj: 'version' } });
    const before = snapshot(root);

    const { status, stderr } = runBump(['1.0.2', '--notes', 'notas'], root);

    expect(status).toBe(1);
    expect(stderr).toContain('Nothing was written');
    expect(stderr).toContain('MARKETING_VERSION not found');
    expect(snapshot(root)).toEqual(before);
  });
});
