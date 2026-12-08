import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { projectRoot } from './versionFixture';

/**
 * check-draft is the pre-publication guard: it compares the draft's asset digest
 * and size with the feed, the sha256 and size printed in the release-note doc
 * with that same asset, the feed's notes with the doc, and the draft's body with
 * that same doc.
 *
 * The release usually comes from `gh`; the cases that do not test that call pass
 * CHECK_DRAFT_ASSETS (a JSON file) and the two that do put a stub `gh` on PATH.
 * Either way the script is the real one, run as a child process.
 */
const SHA = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const REPO = 'https://github.com/earenbaz80/monolith-hi-fi/releases/download';

/** A byte count grouped the way the notes doc writes it: `4 234 916`. */
const grouped = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** The last line of the doc: the sha256 and the size the page prints. */
const shaLine = (sha: string, size: number) => `- sha256: \`${sha}\` (${grouped(size)} bytes)`;

const SIZE = 4_234_916;

const DOC = [
  'Titulo de la version.',
  '',
  '**Seccion**',
  '- Una vineta.',
  '- Otra vineta con `codigo`.',
  shaLine(SHA, SIZE),
].join('\n');

const roots: string[] = [];

/** The rule the feed follows, stated here instead of imported from the script. */
const flattened = (doc: string) =>
  doc
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');

type DraftOptions = {
  version?: string | null;
  sha?: string;
  digest?: string | null;
  /** android.size in the feed; null omits the field. */
  size?: number | null;
  /** size GitHub reports for the asset; null omits the field. */
  assetSize?: number | null;
  doc?: string;
  notes?: string | null;
  /** Body GitHub reports for the release; null omits the field. */
  body?: string | null;
  url?: string;
  withAsset?: boolean;
  withDoc?: boolean;
};

function draftFixture(options: DraftOptions = {}): { root: string; assets: string } {
  const {
    version = '1.0.4',
    sha = SHA,
    digest = `sha256:${sha}`,
    size = SIZE,
    assetSize = size,
    doc = DOC,
    notes = flattened(doc),
    body = doc,
    url = `${REPO}/v1.0.4/app-release.apk`,
    withAsset = true,
    withDoc = true,
  } = options;
  const root = mkdtempSync(join(tmpdir(), 'draft-fixture-'));
  roots.push(root);

  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(
    join(root, 'public/version.json'),
    `${JSON.stringify(
      {
        ...(version === null ? {} : { version }),
        releaseDate: '2026-12-07',
        notes,
        android: { versionCode: 6, downloadUrl: url, sha256: sha, ...(size === null ? {} : { size }) },
      },
      null,
      2,
    )}\n`,
  );
  if (withDoc) writeFileSync(join(root, 'docs/release-notes-1.0.4-android.md'), doc);

  const assets = join(root, 'release.json');
  writeFileSync(
    assets,
    JSON.stringify({
      isDraft: true,
      tagName: 'v1.0.4',
      body: body ?? undefined,
      assets: withAsset
        ? [{ name: 'app-release.apk', size: assetSize ?? undefined, digest: digest ?? undefined }]
        : [],
    }),
  );

  return { root, assets };
}

/** A stub `gh` that answers the `release view` call the script makes. */
function fakeGh(root: string, body: string): string {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), body);
  chmodSync(join(bin, 'gh'), 0o755);
  return bin;
}

function runDraft(
  root: string,
  assets: string | null = null,
  pathPrefix?: string,
): { status: number | null; stdout: string; stderr: string } {
  const env = { ...process.env };
  delete env.CHECK_DRAFT_ROOT;
  delete env.CHECK_DRAFT_ASSETS;
  env.CHECK_DRAFT_ROOT = root;
  if (assets) env.CHECK_DRAFT_ASSETS = assets;
  if (pathPrefix) env.PATH = `${pathPrefix}:${env.PATH ?? ''}`;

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
    expect(runDraft(root, assets).status).toBe(0);
  });

  it('normalizes an uppercase SHA256: prefix and uppercase hex', () => {
    const { root, assets } = draftFixture({ digest: `SHA256:${SHA.toUpperCase()}` });
    expect(runDraft(root, assets).status).toBe(0);
  });

  it('strips a leading v from the feed version before naming the tag and doc', () => {
    const { root, assets } = draftFixture({ version: 'v1.0.4' });
    const { status, stdout } = runDraft(root, assets);

    expect(status).toBe(0);
    expect(stdout).toContain('docs/release-notes-1.0.4-android.md');
  });

  it('fails on the digest, not on the notes, when the draft has other bytes', () => {
    const { root, assets } = draftFixture({ digest: `sha256:${OTHER}` });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el asset del borrador NO coincide con el feed');
    expect(stderr).toContain(SHA);
    expect(stderr).toContain(OTHER);
    expect(stderr).not.toContain('las notas del feed');
  });

  it('fails on the notes before it even reads the release', () => {
    const { root, assets } = draftFixture({ notes: flattened(DOC).replace('Otra', 'La otra') });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('las notas del feed no son el aplanado exacto');
    expect(stderr).not.toContain('el asset del borrador');
  });

  it('points at the exact character where the notes stop matching', () => {
    const { root, assets } = draftFixture({ notes: `${flattened(DOC)} extra` });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    // The feed has extra text after a complete doc: the first difference is its end.
    expect(stderr).toContain(`primer diferencia en el caracter ${flattened(DOC).length}`);
  });

  it('flattens blank lines, CRLF and edge whitespace exactly like the feed', () => {
    const doc =
      'Primera linea.\r\n\r\n  **Seccion**  \r\n- Una vineta.\r\n\r\n- Otra vineta.\r\n' +
      `${shaLine(SHA, SIZE)}\r\n`;
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });
    const { status, stdout } = runDraft(root, assets);

    expect(status).toBe(0);
    expect(stdout).toContain('OK: el borrador coincide con el feed');
  });

  it('fails on the size, not on the digest, when the bytes are the same but the feed size is other', () => {
    const { root, assets } = draftFixture({ assetSize: 4_171_364 });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el tamano del asset del borrador es otro que el del feed');
    expect(stderr).toContain('4234916');
    expect(stderr).toContain('4171364');
    expect(stderr).not.toContain('el asset del borrador NO coincide');
  });

  it('fails when the asset reports no size', () => {
    const { root, assets } = draftFixture({ assetSize: null });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('(sin tamano)');
  });

  it('fails when the feed has no size to compare', () => {
    const { root, assets } = draftFixture({ size: null });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el feed no trae un size valido');
  });

  it('fails when the draft body is not the doc', () => {
    const { root, assets } = draftFixture({ body: 'Notas del build anterior.' });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el cuerpo del borrador no es docs/release-notes-1.0.4-android.md');
    expect(stderr).toContain('refrescalo con: gh release edit v1.0.4 --notes-file');
    expect(stderr).not.toContain('el asset del borrador NO coincide');
  });

  it('ignores trailing whitespace when comparing the body', () => {
    const { root, assets } = draftFixture({ doc: `${DOC}\n`, body: DOC });
    expect(runDraft(root, assets).status).toBe(0);
  });

  it('fails when the doc prints a sha that is not the asset digest', () => {
    const doc = DOC.replace(SHA, OTHER);
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el sha256 impreso en docs/release-notes-1.0.4-android.md');
    expect(stderr).toContain(OTHER);
    expect(stderr).toContain(SHA);
    expect(stderr).not.toContain('el cuerpo del borrador');
  });

  it('fails when the doc prints another size than the asset size', () => {
    const doc = DOC.replace(grouped(SIZE), '4 000 000');
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el tamano impreso en docs/release-notes-1.0.4-android.md');
    expect(stderr).toContain('4000000');
    expect(stderr).toContain(String(SIZE));
  });

  it('fails when the doc does not print the sha256 line', () => {
    const doc = DOC.split('\n').slice(0, -1).join('\n');
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('docs/release-notes-1.0.4-android.md no imprime un sha256');
  });

  it('fails when the doc prints the sha but no byte count', () => {
    const doc = `${DOC.split('\n').slice(0, -1).join('\n')}\n- sha256: \`${SHA}\``;
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('no imprime un tamano en bytes');
  });

  it('accepts an uppercase sha and a size grouped with dots', () => {
    const doc = DOC.replace(
      shaLine(SHA, SIZE),
      `- sha256: \`${SHA.toUpperCase()}\` (4.234.916 bytes)`,
    );
    const { root, assets } = draftFixture({ doc, notes: flattened(doc) });

    expect(runDraft(root, assets).status).toBe(0);
  });

  it('fails when the draft has no body', () => {
    const { root, assets } = draftFixture({ body: null });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el borrador no trae cuerpo');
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

  it('fails when the release file is not JSON', () => {
    const { root } = draftFixture();
    const broken = join(root, 'release-broken.json');
    writeFileSync(broken, '{ not json');
    const { status, stderr } = runDraft(root, broken);

    expect(status).toBe(1);
    expect(stderr).toContain('el release v1.0.4 no es JSON valido');
  });

  it('fails when the notes doc for the feed version is missing', () => {
    const { root, assets } = draftFixture({ withDoc: false });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('no se puede leer docs/release-notes-1.0.4-android.md');
  });

  it('fails when the feed has no notes to compare', () => {
    const { root, assets } = draftFixture({ notes: null });
    const { status, stderr } = runDraft(root, assets);

    expect(status).toBe(1);
    expect(stderr).toContain('el feed no trae notes');
  });

  it.each([
    { name: 'sin version', options: { version: null }, message: 'el feed no trae version' },
    { name: 'con sha256 invalido', options: { sha: 'nope' }, message: 'no trae un sha256 valido' },
    {
      name: 'con downloadUrl no https',
      options: { url: 'http://example.com/app-release.apk' },
      message: 'no trae un downloadUrl https valido',
    },
    {
      name: 'con downloadUrl sin nombre de asset',
      options: { url: `${REPO}/v1.0.4/` },
      message: 'no nombra un asset',
    },
  ] as { name: string; options: DraftOptions; message: string }[])(
    'falla $name con el motivo correcto',
    ({ options, message }) => {
      const { root, assets } = draftFixture(options);
      const { status, stderr } = runDraft(root, assets);

      expect(status).toBe(1);
      expect(stderr).toContain(message);
    },
  );

  it.skipIf(process.platform === 'win32')('reads the release through gh when no fixture is given', () => {
    const { root, assets } = draftFixture();
    const bin = fakeGh(root, `#!/bin/sh\ncat "${assets}"\n`);
    const { status, stdout } = runDraft(root, null, bin);

    expect(status).toBe(0);
    expect(stdout).toContain('OK: el borrador coincide con el feed');
  });

  it.skipIf(process.platform === 'win32')('reports what gh said when the release cannot be read', () => {
    const { root } = draftFixture();
    const bin = fakeGh(root, '#!/bin/sh\necho "HTTP 404: Not Found" >&2\nexit 1\n');
    const { status, stderr } = runDraft(root, null, bin);

    expect(status).toBe(1);
    expect(stderr).toContain('no se pudo leer el release v1.0.4 con gh');
    expect(stderr).toContain('HTTP 404');
  });
});
