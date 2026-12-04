import { describe, expect, it } from 'vitest';
import {
  isSafLibraryEntry,
  planSafScan,
  safEntrySignature,
  safFolderAvailable,
  type SafFolderEntry,
} from '../src/services/nativeSafFolder';

function entry(overrides: Partial<SafFolderEntry> = {}): SafFolderEntry {
  return {
    documentId: 'doc-1',
    name: '01 - Instant Crush.mp3',
    relativePath: '01 - Instant Crush.mp3',
    size: 8_412_200,
    lastModified: 1_700_000_000_000,
    mimeType: 'audio/mpeg',
    ...overrides,
  };
}

describe('safFolderAvailable', () => {
  it('is false outside the Android shell', () => {
    expect(safFolderAvailable()).toBe(false);
  });
});

describe('isSafLibraryEntry', () => {
  it('keeps audio by mime type or extension', () => {
    expect(isSafLibraryEntry(entry())).toBe(true);
    expect(isSafLibraryEntry({ name: 'track.flac', mimeType: 'application/octet-stream' })).toBe(
      true
    );
    expect(isSafLibraryEntry({ name: 'TRACK.MP3', mimeType: '' })).toBe(true);
  });

  it('keeps the lyric sidecars the library reads', () => {
    expect(isSafLibraryEntry({ name: 'track.lrc', mimeType: 'text/plain' })).toBe(true);
  });

  it('drops everything else in the folder', () => {
    expect(isSafLibraryEntry({ name: 'cover.jpg', mimeType: 'image/jpeg' })).toBe(false);
    expect(isSafLibraryEntry({ name: 'notes.txt', mimeType: 'text/plain' })).toBe(false);
    expect(isSafLibraryEntry({ name: 'README', mimeType: '' })).toBe(false);
  });

  it('drops playlists that the platform reports as audio', () => {
    expect(isSafLibraryEntry({ name: 'lista.m3u', mimeType: 'audio/x-mpegurl' })).toBe(false);
    expect(isSafLibraryEntry({ name: 'lista.m3u8', mimeType: 'audio/x-mpegurl' })).toBe(false);
    expect(isSafLibraryEntry({ name: 'lista.pls', mimeType: 'audio/x-scpls' })).toBe(false);
  });
});

describe('safEntrySignature', () => {
  it('matches the three-part signature the library already stores', () => {
    expect(safEntrySignature(entry())).toBe(
      '01 - Instant Crush.mp3::8412200::1700000000000'
    );
  });
});

describe('planSafScan', () => {
  it('reads only what the library has never seen', () => {
    const known = new Set([safEntrySignature(entry())]);
    const plan = planSafScan(
      [entry(), entry({ documentId: 'doc-2', name: '02 - New Song.mp3', relativePath: '02 - New Song.mp3' })],
      known
    );
    expect(plan.entries.map((e) => e.name)).toEqual(['02 - New Song.mp3']);
    expect(plan.skipped).toBe(1);
  });

  it('skips a file edited in place, because its signature changed', () => {
    const known = new Set([safEntrySignature(entry({ size: 1 }))]);
    const plan = planSafScan([entry()], known);
    expect(plan.entries).toHaveLength(1);
    expect(plan.skipped).toBe(0);
  });

  it('ignores non-library files and repeats of the same signature', () => {
    const plan = planSafScan(
      [
        entry({ documentId: 'a', name: 'cover.jpg', mimeType: 'image/jpeg' }),
        entry({ documentId: 'b' }),
        entry({ documentId: 'c' }),
      ],
      new Set()
    );
    expect(plan.entries).toHaveLength(1);
    expect(plan.skipped).toBe(1);
  });

  it('handles an empty folder', () => {
    expect(planSafScan([], new Set())).toEqual({ entries: [], skipped: 0 });
  });
});
