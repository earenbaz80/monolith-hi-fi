import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Fixtures for the version scripts. They exist so the tests can point the real
 * CLIs at a throwaway tree instead of the repository: the scripts read five
 * files, and every case worth covering (a missing pattern, a malformed value, a
 * bump that must not write) needs a different tree.
 *
 * Each script honours its own environment variable, so a fixture directory is
 * passed to all of them at once.
 */
export const projectRoot = fileURLToPath(new URL('..', import.meta.url));

export type SourceFile = 'package.json' | 'appInfo' | 'version.json' | 'gradle' | 'pbxproj';

export type FixtureOptions = {
  version?: string;
  build?: string;
  /** Per-file version overrides, to create a mismatch on purpose. */
  versions?: Partial<Record<SourceFile, string>>;
  /** Drops the reported field from that file, to test the "pattern not found" guard. */
  omit?: Partial<Record<SourceFile, 'version' | 'build'>>;
};

function pbxproj(version: string, build: string, options: FixtureOptions): string {
  const lines = ['/* Begin XCBuildConfiguration section */'];
  for (const name of ['Debug', 'Release']) {
    lines.push('\t\tbuildSettings = {');
    if (options.omit?.pbxproj !== 'build') lines.push(`\t\t\t\tCURRENT_PROJECT_VERSION = ${build};`);
    if (options.omit?.pbxproj !== 'version') lines.push(`\t\t\t\tMARKETING_VERSION = ${version};`);
    lines.push('\t\t};', `\t\tname = ${name};`);
  }
  lines.push('/* End XCBuildConfiguration section */');
  return lines.join('\n');
}

/** Writes a complete, self-consistent fixture tree and returns its directory. */
export function createVersionFixture(options: FixtureOptions = {}): string {
  const { version = '1.0.1', build = '2', omit = {} } = options;
  const root = mkdtempSync(join(tmpdir(), 'version-fixture-'));
  const fileVersion = (file: SourceFile) => options.versions?.[file] ?? version;

  const write = (relativePath: string, contents: string) => {
    const target = join(root, relativePath);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, contents);
  };

  const packageJson = { name: 'fixture', ...(omit['package.json'] ? {} : { version: fileVersion('package.json') }) };
  write('package.json', `${JSON.stringify(packageJson, null, 2)}\n`);
  write(
    'src/config/appInfo.ts',
    `export const APP_NAME = 'Fixture';\n` +
      (omit.appInfo ? '' : `export const APP_VERSION = '${fileVersion('appInfo')}';\n`),
  );
  write(
    'public/version.json',
    `${JSON.stringify(
      {
        ...(omit['version.json'] ? {} : { version: fileVersion('version.json') }),
        releaseDate: '2026-11-28',
        notes: 'Notas viejas de la version anterior.',
      },
      null,
      2,
    )}\n`,
  );
  write(
    'android/app/build.gradle',
    [
      'android {',
      '    defaultConfig {',
      ...(omit.gradle === 'build' ? [] : [`        versionCode ${build}`]),
      ...(omit.gradle === 'version' ? [] : [`        versionName "${fileVersion('gradle')}"`]),
      '    }',
      '}',
      '',
    ].join('\n'),
  );
  write('ios/App/App.xcodeproj/project.pbxproj', `${pbxproj(fileVersion('pbxproj'), build, options)}\n`);

  return root;
}

/**
 * Runs one of the version scripts against `root` (or the repository when no root
 * is given). process.execPath is whatever runs the tests — Node in CI, bun
 * locally — which is also what scripts/run-node.sh picks for the verify chain.
 */
export function runVersionScript(
  script: string,
  args: string[] = [],
  root?: string,
): { status: number | null; stdout: string; stderr: string } {
  const env = { ...process.env };
  for (const name of ['CHECK_VERSIONS_ROOT', 'BUMP_VERSION_ROOT', 'TAG_VERSION_ROOT']) delete env[name];
  if (root) {
    env.CHECK_VERSIONS_ROOT = root;
    env.BUMP_VERSION_ROOT = root;
    env.TAG_VERSION_ROOT = root;
  }

  const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', script), ...args], {
    cwd: projectRoot,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
