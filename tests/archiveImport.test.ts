import { describe, expect, it } from 'vitest';
import {
  acceptsDownloadedAudio,
  archiveFileName,
  archiveMetadataUrl,
  buildArchiveDownloadUrl,
  hasAudioExtension,
  isAudioContentType,
  normalizeContentType,
  parseArchiveUrl,
  sanitizeArchiveFileName,
  selectArchiveAudioFiles,
} from '../src/services/archiveImport';

const ITEM = 'gd1977-05-08.sbd.hicks.4982.sbeok.shnf';

describe('parseArchiveUrl', () => {
  it('reads an item page', () => {
    expect(parseArchiveUrl(`https://archive.org/details/${ITEM}`)).toEqual({
      ok: true,
      target: { identifier: ITEM },
    });
  });

  it('accepts a link without a scheme or the www host', () => {
    expect(parseArchiveUrl(`archive.org/details/${ITEM}`)).toEqual({
      ok: true,
      target: { identifier: ITEM },
    });
    expect(parseArchiveUrl(`https://www.archive.org/details/${ITEM}`)).toEqual({
      ok: true,
      target: { identifier: ITEM },
    });
  });

  it('ignores the query string and a trailing slash', () => {
    expect(parseArchiveUrl(`https://archive.org/details/${ITEM}/?start=2`)).toEqual({
      ok: true,
      target: { identifier: ITEM },
    });
  });

  it('keeps the file path of a download link', () => {
    expect(parseArchiveUrl(`https://archive.org/download/${ITEM}/disc1/01%20Intro.flac`)).toEqual({
      ok: true,
      target: { identifier: ITEM, filePath: 'disc1/01 Intro.flac' },
    });
    expect(parseArchiveUrl(`https://archive.org/details/${ITEM}/cover.jpg`)).toEqual({
      ok: true,
      target: { identifier: ITEM, filePath: 'cover.jpg' },
    });
  });

  it('treats surrounding whitespace as padding', () => {
    expect(parseArchiveUrl(`  https://archive.org/details/${ITEM}  `).ok).toBe(true);
  });

  it('refuses an empty field', () => {
    expect(parseArchiveUrl('   ')).toEqual({ ok: false, error: 'empty' });
  });

  it('refuses another host and a non-URL', () => {
    expect(parseArchiveUrl(`https://example.com/details/${ITEM}`)).toEqual({
      ok: false,
      error: 'unsupported',
    });
    expect(parseArchiveUrl('not a url')).toEqual({ ok: false, error: 'unsupported' });
    // A host that only contains the name must not pass.
    expect(parseArchiveUrl(`https://archive.org.evil.test/details/${ITEM}`)).toEqual({
      ok: false,
      error: 'unsupported',
    });
  });

  it('refuses an archive.org link that is not an item', () => {
    expect(parseArchiveUrl('https://archive.org/')).toEqual({ ok: false, error: 'item' });
    expect(parseArchiveUrl('https://archive.org/details/')).toEqual({ ok: false, error: 'item' });
    expect(parseArchiveUrl('https://archive.org/metadata/abc')).toEqual({
      ok: false,
      error: 'item',
    });
  });

  it('refuses an identifier that escapes the item', () => {
    expect(parseArchiveUrl('https://archive.org/details/..%2Fetc')).toEqual({
      ok: false,
      error: 'item',
    });
  });
});

describe('archive URLs', () => {
  it('builds the metadata endpoint', () => {
    expect(archiveMetadataUrl(ITEM)).toBe(`https://archive.org/metadata/${ITEM}`);
  });

  it('encodes every segment of a download path', () => {
    expect(buildArchiveDownloadUrl(ITEM, 'disc 1/01 Intro #2.flac')).toBe(
      `https://archive.org/download/${ITEM}/disc%201/01%20Intro%20%232.flac`
    );
  });
});

describe('archiveFileName', () => {
  it('takes the last segment of a nested path', () => {
    expect(archiveFileName('disc 1/01 Intro.flac', ITEM)).toBe('01 Intro.flac');
  });

  it('decodes a percent-encoded name', () => {
    expect(archiveFileName('disc1/01%20Intro%20%2B%20Outro.flac', ITEM)).toBe(
      '01 Intro + Outro.flac'
    );
  });

  it('replaces the characters a file name cannot carry', () => {
    expect(archiveFileName('a/b:c*d?.mp3', ITEM)).toBe('b-c-d-.mp3');
    expect(sanitizeArchiveFileName('take\t1\n.flac')).toBe('take 1 .flac');
  });

  it('falls back to the identifier when the path has no usable name', () => {
    expect(archiveFileName('', ITEM)).toBe(ITEM);
    expect(archiveFileName(undefined, ITEM)).toBe(ITEM);
  });

  it('uses the last segment of a trailing-slash path', () => {
    expect(archiveFileName('disc1/', ITEM)).toBe('disc1');
  });

  it('refuses a name made only of dots', () => {
    expect(archiveFileName(undefined, '..')).toBe('archive-audio');
    expect(archiveFileName('a/../..', '..')).toBe('archive-audio');
  });
});

describe('content type validation', () => {
  it('normalises the header', () => {
    expect(normalizeContentType('Audio/FLAC; charset=binary')).toBe('audio/flac');
    expect(normalizeContentType(null)).toBe('');
  });

  it('recognises the audio types the archive serves', () => {
    expect(isAudioContentType('audio/flac')).toBe(true);
    expect(isAudioContentType('audio/mpeg; charset=utf-8')).toBe(true);
    expect(isAudioContentType('application/ogg')).toBe(true);
    expect(isAudioContentType('AUDIO/OGG')).toBe(true);
    expect(isAudioContentType('text/html')).toBe(false);
    expect(isAudioContentType(null)).toBe(false);
  });

  it('accepts a declared audio type even without an extension', () => {
    expect(acceptsDownloadedAudio('audio/flac', 'download')).toBe(true);
  });

  it('falls back to the extension for a generic or missing type', () => {
    expect(acceptsDownloadedAudio('application/octet-stream', 'take.flac')).toBe(true);
    expect(acceptsDownloadedAudio(null, 'take.flac')).toBe(true);
    expect(acceptsDownloadedAudio('application/octet-stream', 'notes.txt')).toBe(false);
    expect(acceptsDownloadedAudio(undefined, 'notes.txt')).toBe(false);
  });

  it('rejects an error page even when the name looks like audio', () => {
    expect(acceptsDownloadedAudio('text/html; charset=utf-8', 'track.mp3')).toBe(false);
    expect(acceptsDownloadedAudio('application/json', 'track.flac')).toBe(false);
  });

  it('knows which extensions count as audio', () => {
    expect(hasAudioExtension('take.FLAC')).toBe(true);
    expect(hasAudioExtension('take.flac.sha1')).toBe(false);
    expect(hasAudioExtension('take')).toBe(false);
  });
});

describe('selectArchiveAudioFiles', () => {
  const metadata = {
    files: [
      { name: ITEM + '_files.xml', size: '1200', format: 'Metadata' },
      { name: 'cover.jpg', size: '90000', format: 'JPEG' },
      { name: 'disc1/01 Intro.flac', size: '41000000', format: 'Flac' },
      { name: 'disc1/02 Jam.mp3', size: 12345678, format: 'VBR MP3' },
      { name: 'disc1/01 Intro.flac', size: '41000000', format: 'Flac' },
      { name: 'checksums.md5', size: 'n/a' },
    ],
  };

  it('keeps the audio entries in item order, without duplicates', () => {
    expect(selectArchiveAudioFiles(metadata)).toEqual([
      { name: 'disc1/01 Intro.flac', size: 41000000 },
      { name: 'disc1/02 Jam.mp3', size: 12345678 },
    ]);
  });

  it('narrows the list to the file a download link named', () => {
    expect(selectArchiveAudioFiles(metadata, 'disc1/02 Jam.mp3')).toEqual([
      { name: 'disc1/02 Jam.mp3', size: 12345678 },
    ]);
  });

  it('returns nothing for a link to a non-audio file', () => {
    expect(selectArchiveAudioFiles(metadata, 'cover.jpg')).toEqual([]);
  });

  it('reports an unknown size as null instead of guessing', () => {
    const result = selectArchiveAudioFiles({ files: [{ name: 'x.flac', size: 'n/a' }] });

    expect(result).toEqual([{ name: 'x.flac', size: null }]);
  });

  it('survives a metadata payload without files', () => {
    expect(selectArchiveAudioFiles(null)).toEqual([]);
    expect(selectArchiveAudioFiles({ is_dark: true })).toEqual([]);
    expect(selectArchiveAudioFiles({ files: 'nope' })).toEqual([]);
    expect(selectArchiveAudioFiles({ files: [null, 3, { name: 42 }] })).toEqual([]);
  });
});
