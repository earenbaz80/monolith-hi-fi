#!/usr/bin/env node
/**
 * Prints where the release stands, from the facts instead of from memory.
 *
 * The runbook is prose and the steps depend on each other in one order: the tag
 * before publishing (or GitHub creates it at the remote main, still the previous
 * release), the release before check:release, main last. Remembering which of
 * those already happened is how a release gets published out of order, so this
 * reads the repository, the draft and the feed and answers two questions: is
 * everything consistent, and which step comes next.
 *
 * It never writes and never publishes: it only reads. `git` and `gh` are called
 * read-only, and the network is only used to refresh origin/main and ask for the
 * tag. The tests point RELEASE_STATUS_ROOT at a fixture repository and
 * RELEASE_STATUS_RELEASE_JSON at the release JSON, so the comparison and the
 * pending step are exercised without a logged-in gh.
 *
 * Usage: npm run release:status
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// RELEASE_STATUS_ROOT lets the tests point the script at a fixture repository.
const ROOT = process.env.RELEASE_STATUS_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

const STEPS = {
  1: 'crear el borrador y subir el APK (gh release create/upload), paso 1',
  2: 'regenerar el feed desde el doc con npm run release:build (paso 2)',
  3: 'refrescar el cuerpo del borrador (gh release edit --notes-file ...), paso 3',
  4: 'crear el tag con npm run version:tag y empujarlo (git push origin refs/tags/vX), paso 4',
  5: 'publicar el release (gh release edit vX --draft=false --verify-tag), paso 5',
  6: 'correr npm run check:release contra el asset publicado (paso 6)',
  7: 'empujar main (git push origin main), paso 7',
  8: 'esperar el cache de raw.githubusercontent (paso 8)',
  9: 'probar la actualizacion desde el telefono (Ajustes, paso 9)',
};

/** The feed's notes format: non-empty lines, trimmed, joined by one space. */
function flattenReleaseNotes(markdown) {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');
}

/** The `- [ ]` / `- [x]` items of the runbook's "Antes de publicar" list. */
export function parseChecklist(markdown) {
  const items = [];
  let inItem = false;
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^- \[( |x|X)\]\s+(.*)$/);
    if (match) {
      items.push({ checked: match[1].toLowerCase() === 'x', text: match[2].trim() });
      inItem = true;
    } else if (inItem && /^\s{2,}\S/.test(line)) {
      const last = items.at(-1);
      last.text = `${last.text} ${line.trim()}`;
    } else if (line.trim() !== '') {
      inItem = false;
    }
  }
  return items;
}

/**
 * The first thing that has to happen, from the facts. The order is the runbook's
 * and explains why the tag comes before publishing: a draft published without
 * its tag makes GitHub create it at the remote main, the previous release.
 */
export function nextStep(facts) {
  if (facts.dirty > 0) {
    return { number: null, what: 'commitear o descartar los cambios del arbol antes de nada' };
  }
  if (facts.release === 'unknown') {
    return { number: null, what: 'no se pudo leer el borrador con gh: arreglar el acceso antes de seguir' };
  }
  if (facts.release === 'missing') return { number: 1, what: STEPS[1] };
  if (!facts.assetMatches) {
    return { number: 1, what: 'subir este build al borrador (gh release upload ... --clobber), paso 1' };
  }
  if (!facts.notesMatch) return { number: 2, what: STEPS[2] };
  if (!facts.bodyMatch) return { number: 3, what: STEPS[3] };
  if (!facts.tagLocal) return { number: 4, what: STEPS[4] };
  if (facts.tagRemote === null) {
    return { number: 4, what: 'el tag existe en local pero no se pudo consultar origin: reintentar (paso 4)' };
  }
  if (!facts.tagRemote) {
    return { number: 4, what: 'empujar el tag que ya existe en local (git push origin refs/tags/vX), paso 4' };
  }
  if (facts.release === 'draft') return { number: 5, what: STEPS[5] };
  if (facts.ahead > 0) return { number: 6, what: STEPS[6] };
  return { number: 9, what: STEPS[9] };
}

function main() {
  const run = (command, args) =>
    execFileSync(command, args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  const lines = [];
  const say = (label, value) => lines.push(`${label.padEnd(10)}${value}`);

  // --- feed ----------------------------------------------------------------

  let feed;
  try {
    feed = JSON.parse(readFileSync(join(ROOT, 'public', 'version.json'), 'utf8'));
  } catch (error) {
    console.error(`error: no se puede leer public/version.json (${error.code || error.message})`);
    process.exit(1);
  }
  const version = String(feed?.version ?? '')
    .replace(/^v/i, '')
    .trim();
  const tagName = `v${version}`;
  const expectedSha = String(feed?.android?.sha256 ?? '').toLowerCase();
  const expectedSize = Number.isInteger(feed?.android?.size) ? feed.android.size : null;
  let assetName = null;
  try {
    assetName = new URL(String(feed?.android?.downloadUrl ?? '')).pathname.split('/').pop() || null;
  } catch {
    assetName = null;
  }

  // --- git -----------------------------------------------------------------

  const facts = { dirty: 0, ahead: 0, aheadKnown: false, tagLocal: false, tagRemote: null };

  try {
    const status = run('git', ['status', '--porcelain']);
    facts.dirty = status === '' ? 0 : status.split('\n').length;
    say('arbol', facts.dirty === 0 ? 'limpio' : `${facts.dirty} archivo(s) sin commitear`);
  } catch (error) {
    say('arbol', `no se pudo leer (${String(error.message).split('\n')[0]})`);
  }

  try {
    run('git', ['fetch', '--quiet', 'origin', 'main']);
  } catch {
    // Being offline is not an error: the local origin/main ref is still the answer.
  }
  try {
    const [behind, ahead] = run('git', ['rev-list', '--left-right', '--count', 'origin/main...HEAD'])
      .split(/\s+/)
      .map(Number);
    facts.ahead = ahead;
    facts.aheadKnown = true;
    say(
      'origin',
      `${ahead} adelante, ${behind} atras de origin/main` +
        (behind > 0 ? ' (hay que rebasar antes de taggear)' : ''),
    );
  } catch {
    say('origin', 'no se pudo comparar con origin/main');
  }

  try {
    facts.tagLocal = run('git', ['tag', '--list', tagName]) !== '';
    facts.tagRemote = run('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tagName}`]) !== '';
  } catch {
    // ls-remote needs the network; without it the remote tag stays unknown.
  }
  say(
    'tag',
    `local ${facts.tagLocal ? 'si' : 'no'} · remoto ${
      facts.tagRemote === null ? 'sin consultar' : facts.tagRemote ? 'si' : 'no'
    }`,
  );

  // --- release -------------------------------------------------------------

  let release = null;
  let releaseState = 'unknown';
  let releaseDetail = '';
  try {
    const text = process.env.RELEASE_STATUS_RELEASE_JSON
      ? readFileSync(process.env.RELEASE_STATUS_RELEASE_JSON, 'utf8')
      : run('gh', ['release', 'view', tagName, '--json', 'isDraft,tagName,body,assets']);
    release = JSON.parse(text);
    releaseState = release?.isDraft ? 'draft' : 'published';
    say('release', `${releaseState === 'draft' ? 'borrador' : 'publicado'} ${tagName}`);
  } catch (error) {
    const detail = String(error?.stderr || error.message)
      .trim()
      .split('\n')[0];
    releaseState = /not found|404/i.test(detail) ? 'missing' : 'unknown';
    releaseDetail = detail;
    say('release', releaseState === 'missing' ? `no existe ${tagName}` : `no se pudo leer: ${detail}`);
  }

  // --- draft against the feed and the doc ----------------------------------

  const notesDoc = join('docs', `release-notes-${version}-android.md`);
  let doc = null;
  try {
    doc = readFileSync(join(ROOT, notesDoc), 'utf8');
  } catch {
    doc = null;
  }

  const asset = Array.isArray(release?.assets)
    ? release.assets.find((entry) => entry?.name === assetName)
    : null;
  const digest = String(asset?.digest ?? '')
    .replace(/^sha256:/i, '')
    .toLowerCase();
  const digestMatches = digest !== '' && digest === expectedSha;
  const sizeMatches = expectedSize !== null && asset?.size === expectedSize;
  const assetMatches = digestMatches && sizeMatches;

  if (!asset) {
    say('asset', assetName ? `el borrador no tiene ${assetName}` : 'el feed no nombra un asset');
  } else {
    const shown = `${String(asset.digest ?? '(sin digest)').replace(/^sha256:/i, '')} / ${
      asset.size ?? '?'
    } bytes`;
    say('asset', `${shown} ${assetMatches ? '(coincide con el feed)' : '(NO coincide con el feed)'}`);
  }

  const notesMatch =
    doc !== null && typeof feed.notes === 'string' && flattenReleaseNotes(doc) === feed.notes;
  if (doc === null) say('notas', `no se puede leer ${notesDoc}`);
  else say('notas', notesMatch ? 'el feed es el aplanado del doc' : 'el feed NO es el aplanado del doc');

  const bodyMatch =
    doc !== null && typeof release?.body === 'string' && release.body.trimEnd() === doc.trimEnd();
  if (doc === null) say('cuerpo', `no se puede leer ${notesDoc}`);
  else say('cuerpo', bodyMatch ? 'el borrador muestra el doc' : 'el borrador NO muestra el doc');

  // --- checklist and the pending step --------------------------------------

  let checklist = [];
  try {
    checklist = parseChecklist(
      readFileSync(join(ROOT, 'docs', `release-${version}-publish.md`), 'utf8'),
    );
  } catch {
    checklist = [];
  }
  const open = checklist.filter((item) => !item.checked);
  say('checklist', open.length === 0 ? 'sin pendientes' : `${open.length} pendiente(s)`);
  for (const item of open) lines.push(`          - ${item.text}`);

  const step = nextStep({
    dirty: facts.dirty,
    ahead: facts.ahead,
    release: releaseState,
    assetMatches,
    notesMatch,
    bodyMatch,
    tagLocal: facts.tagLocal,
    tagRemote: facts.tagRemote,
  });

  console.log(lines.join('\n'));
  console.log(`\nsiguiente ${step.number === null ? '' : `paso ${step.number}: `}${step.what}`);
  if (releaseState === 'unknown' && releaseDetail) console.log(`detalle   ${releaseDetail}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
