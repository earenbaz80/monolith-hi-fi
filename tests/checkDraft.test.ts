import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { projectRoot } from './versionFixture';

/**
 * check-draft is the pre-publication guard: it compares the draft's asset digest
 * with the feed's sha256 and the feed's notes with the release-note doc. The
 * release comes from a JSON fixture (CHECK_DRAFT_ASSETS), so these cases cover
 * each mismatch without gh or a network.
 */
const SHA = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const REPO = 'https://github.com/earenbaz80/monolith-hi-fi/releases/download';

const DOC = ['Titulo de la version.', '', '**Seccion**', '- Una vineta.', '- Otra vineta con `codigo`.'].join('\n');

const roots: string[] = [];

const flattened = (doc: string) =>
  doc
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');

type DraftOptions = {
  sha?: string;
  digest?: string | null;
  doc?: string;
  notes?: string | null;
  withAsset?: boolean;
};

function draftFixture(options: DraftOptions = {}): { root: string; assets: string } {
  const {
    sha = SHA,
    digest = `sha256:${sha}`,
    doc = DOC,
    notes = flattened(DOC),
    withAsset = true,
  } = options;
  const root = mkdtempSync(join(tmpdir(), 'draft-fixture-'));
  roots.push(root);

  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(
    join(root, 'public/version.json'),
    `${JSON.stringify(
      {
        version: '1.0.4',
        releaseDate: '2026-12-07',
        notes,
        android: { versionCode: 6, downloadUrl: `${REPO}/v1.0.4/app-release.apk`, sha256: sha },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(join(root, 'docs/release-notes-1.0.4-android.md'), doc);

  const assets = join(root, 'release.json');
  writeFileSync(
    assets,
    JSON.stringify({
      isDraft: true,
      tagName: 'v1.0.4',
      assets: withAsset
        ? [{ name: 'app-release.apk', size: 4_234_916, digest: digest ?? undefined }]
        : [],
    }),
  );

  return { root, assets };
}

function runDraft(root: string, assets: string): { status: number | null; stdout: string; stderr: string } {
  const env = { ...process.env };
  delete env.CHECK_DRAFT_ROOT;
  delete env.CHECK_DRAFT_ASSETS;
  env.CHECK_DRAFT_ROOT = root;
  env.CHECK_DRAFT_ASSETS = assets;

  const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'check-draft.mjs')], {
    cwd: projectRoot,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('check-draft', () => {
  it('passes when the draft digest and the notes match the feed', () => {
    const { root, assets } = draftFixture();
    const { status, stdout } = runDraft(root, assets);

    expect(status).toBe(0);
    expect(stdout).toContain('OK: el borrador coincide con el feed');
  });

  it('accepts the digest without the sha256: prefix GitHub adds', () => {
    const { root, assets } = draftFixture({ digest: SHA });
    const { status } = runDraft(root, assets);

    expect(status).toBe(0);
  });

  it('fails when the draft asset has a different digest than the feed', () => {
    const { root, assets } = draftFixture({ digest: `sha256:${OTHER}` });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el asset del borrador NO coincide con el feed');
    expect(stderr).toContain(SHA);
    expect(stderr).toContain(OTHER);
  });

  it('fails when the draft has no asset with the name the feed URL asks for', () => {
    const { root, assets } = draftFixture({ withAsset: false });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('no tiene el asset app-release.apk');
  });

  it('fails when the asset carries no digest to compare', () => {
    const { root, assets } = draftFixture({ digest: null });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('no trae un digest sha256');
  });

  it('fails when the feed notes are not the exact flattening of the doc', () => {
    const { root, assets } = draftFixture({ notes: flattened(DOC).replace('Otra', 'La otra') });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('las notas del feed no son el aplanado exacto');
    expect(stderr).toContain('primer diferencia en el caracter');
  });

  it('flattens blank lines, CRLF and edge whitespace exactly like the feed', () => {
    const doc = 'Primera linea.\r\n\r\n  **Seccion**  \r\n- Una vineta.\r\n\r\n- Otra vineta.\r\n';
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });
    const { status, stdout } = runDraft(root, assets);

    expect(status).toBe(0);
    expect(stdout).toContain('OK: el borrador coincide con el feed');
  });

  it('fails when the feed has no notes to compare', () => {
    const { root, assets } = draftFixture({ notes: null });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el feed no trae notes');
  });
});
