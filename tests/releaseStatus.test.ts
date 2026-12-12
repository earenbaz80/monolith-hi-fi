import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { nextStep, parseChecklist } from '../scripts/release-status.mjs';
import { projectRoot } from './versionFixture';

/**
 * release:status answers two questions from facts: is the release consistent,
 * and which runbook step comes next. nextStep and parseChecklist are the rules,
 * tested directly; one end-to-end case runs the script against a real git
 * repository with a bare remote to prove the git wiring.
 */
const SHA = 'a'.repeat(64);
const DOC = ['Titulo de la version.', '', '- Una vineta.'].join('\n');
const CHECKLIST = [
  '## Antes de publicar',
  '',
  '- [ ] La verificacion en el Fold esta cerrada: biblioteca restaurada y',
  '      exportacion revisada.',
  '- [x] `npm run verify` en verde.',
].join('\n');

const facts = (overrides: Record<string, unknown> = {}) => ({
  dirty: 0,
  ahead: 0,
  release: 'draft',
  assetMatches: true,
  notesMatch: true,
  bodyMatch: true,
  tagLocal: true,
  tagRemote: true,
  ...overrides,
});

describe('nextStep', () => {
  it('asks for a clean tree before anything else', () => {
    expect(nextStep(facts({ dirty: 2, release: 'missing' }))).toEqual({
      number: null,
      what: 'commitear o descartar los cambios del arbol antes de nada',
    });
  });

  it('says the draft has to be created when there is no release', () => {
    expect(nextStep(facts({ release: 'missing' })).number).toBe(1);
  });

  it('asks to upload the build when the draft asset is not the feed one', () => {
    const step = nextStep(facts({ assetMatches: false }));
    expect(step.number).toBe(1);
    expect(step.what).toContain('subir este build');
  });

  it('asks to regenerate the feed when the notes are not the flattened doc', () => {
    const step = nextStep(facts({ notesMatch: false }));
    expect(step.number).toBe(2);
    expect(step.what).toContain('release:build');
  });

  it('asks to refresh the body when the draft does not show the doc', () => {
    const step = nextStep(facts({ bodyMatch: false }));
    expect(step.number).toBe(3);
    expect(step.what).toContain('--notes-file');
  });

  it('asks for the tag before publishing, even with everything else ready', () => {
    expect(nextStep(facts({ tagLocal: false })).number).toBe(4);
  });

  it('asks to push the tag when it only exists locally', () => {
    const step = nextStep(facts({ tagRemote: false }));
    expect(step.number).toBe(4);
    expect(step.what).toContain('empujar el tag');
  });

  it('publishes only after the tag is on the remote', () => {
    expect(nextStep(facts()).number).toBe(5);
  });

  it('runs check:release once the release is out and main is still behind', () => {
    const step = nextStep(facts({ release: 'published', ahead: 30 }));
    expect(step.number).toBe(6);
    expect(step.what).toContain('check:release');
  });

  it('ends at the phone once the release is published and main is pushed', () => {
    expect(nextStep(facts({ release: 'published', ahead: 0 })).number).toBe(9);
  });

  it('stops when the release cannot be read, instead of guessing', () => {
    expect(nextStep(facts({ release: 'unknown' })).number).toBeNull();
  });
});

describe('parseChecklist', () => {
  it('reads the checked and unchecked items and joins their wrapped lines', () => {
    expect(parseChecklist(CHECKLIST)).toEqual([
      {
        checked: false,
        text: 'La verificacion en el Fold esta cerrada: biblioteca restaurada y exportacion revisada.',
      },
      { checked: true, text: '`npm run verify` en verde.' },
    ]);
  });

  it('returns nothing when the doc has no checklist', () => {
    expect(parseChecklist('# Publicar\n\nTexto.')).toEqual([]);
  });
});

/** A repository with one commit and a bare remote, so origin/main exists. */
function createRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'status-fixture-'));
  roots.push(root);
  const git = (args: string[], cwd = root) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  const write = (relativePath: string, contents: string) => {
    const target = join(root, relativePath);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, contents);
  };
  write(
    'public/version.json',
    `${JSON.stringify(
      {
        version: '1.0.4',
        releaseDate: '2026-12-07',
        notes: DOC.split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .join(' '),
        android: {
          versionCode: 6,
          downloadUrl: 'https://github.com/earenbaz80/monolith-hi-fi/releases/download/v1.0.4/app-release.apk',
          sha256: SHA,
          size: 4_171_364,
        },
      },
      null,
      2,
    )}\n`,
  );
  write('docs/release-notes-1.0.4-android.md', DOC);
  write('docs/release-1.0.4-publish.md', CHECKLIST);

  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['add', '.']);
  git(['commit', '-q', '-m', 'fixture']);
  const remote = mkdtempSync(join(tmpdir(), 'status-remote-'));
  roots.push(remote);
  git(['init', '-q', '--bare', remote], tmpdir());
  git(['remote', 'add', 'origin', remote]);
  git(['push', '-q', '-u', 'origin', 'main']);
  return root;
}

const roots: string[] = [];

const releaseJson = (options: { isDraft?: boolean; body?: string } = {}): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'status-release-')), 'release.json');
  roots.push(join(file, '..'));
  writeFileSync(
    file,
    JSON.stringify({
      isDraft: options.isDraft ?? true,
      tagName: 'v1.0.4',
      body: options.body ?? DOC,
      assets: [{ name: 'app-release.apk', size: 4_171_364, digest: `sha256:${SHA}` }],
    }),
  );
  return file;
};

function runStatus(root: string, release: string): { status: number | null; stdout: string; stderr: string } {
  const env = { ...process.env };
  delete env.RELEASE_STATUS_ROOT;
  delete env.RELEASE_STATUS_RELEASE_JSON;
  env.RELEASE_STATUS_ROOT = root;
  env.RELEASE_STATUS_RELEASE_JSON = release;
  const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'release-status.mjs')], {
    cwd: projectRoot,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('release:status', () => {
  it('reports a clean tree, the draft against the feed and the tag as the next step', () => {
    const root = createRepo();
    const { status, stdout } = runStatus(root, releaseJson());

    expect(status).toBe(0);
    expect(stdout).toContain('arbol     limpio');
    expect(stdout).toContain('0 adelante, 0 atras de origin/main');
    expect(stdout).toContain('borrador v1.0.4');
    expect(stdout).toContain('(coincide con el feed)');
    expect(stdout).toContain('local no · remoto no');
    expect(stdout).toContain('cuerpo    el borrador muestra el doc');
    expect(stdout).toContain('siguiente paso 4:');
  });

  it('says publicado, not borrador, once the release is out', () => {
    const root = createRepo();
    const { stdout } = runStatus(root, releaseJson({ isDraft: false }));

    expect(stdout).toContain('publicado v1.0.4');
    expect(stdout).toContain('cuerpo    el release publicado muestra el doc');
    expect(stdout).not.toContain('el borrador muestra');
  });

  it('moves to publishing once the tag is pushed', () => {
    const root = createRepo();
    execFileSync('git', ['tag', '-a', 'v1.0.4', '-m', 'Monolith Hi-Fi 1.0.4'], { cwd: root });
    execFileSync('git', ['push', '-q', 'origin', 'refs/tags/v1.0.4'], { cwd: root });
    const { stdout } = runStatus(root, releaseJson());

    expect(stdout).toContain('local si · remoto si');
    expect(stdout).toContain('siguiente paso 5:');
  });

  it('reports the open checklist items of the runbook', () => {
    const root = createRepo();
    const { stdout } = runStatus(root, releaseJson());

    expect(stdout).toContain('checklist 1 pendiente(s)');
    expect(stdout).toContain('biblioteca restaurada y exportacion revisada');
  });

  it('flags a dirty tree as the thing to fix first', () => {
    const root = createRepo();
    writeFileSync(join(root, 'pendiente.txt'), 'sin commitear\n');
    const { stdout } = runStatus(root, releaseJson());

    expect(stdout).toContain('1 archivo(s) sin commitear');
    expect(stdout).toContain('siguiente commitear o descartar');
  });

  it('flags an asset that is not the feed one', () => {
    const root = createRepo();
    const file = join(mkdtempSync(join(tmpdir(), 'status-release-')), 'release.json');
    roots.push(join(file, '..'));
    writeFileSync(
      file,
      JSON.stringify({
        isDraft: true,
        tagName: 'v1.0.4',
        body: DOC,
        assets: [{ name: 'app-release.apk', size: 4_171_364, digest: `sha256:${'b'.repeat(64)}` }],
      }),
    );
    const { stdout } = runStatus(root, file);

    expect(stdout).toContain('(NO coincide con el feed)');
    expect(stdout).toContain('siguiente paso 1: subir este build');
  });
});
