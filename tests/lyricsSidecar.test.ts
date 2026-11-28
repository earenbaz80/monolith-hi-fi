import { describe, expect, it } from 'vitest';
import {
  normalizeLyricsStem,
  resolveLyricsSidecarUpdate,
  selectLyricsSidecarCandidates,
  selectLyricsSidecarRemovals,
  type LyricsSidecarFile,
  type SidecarTrack,
} from '../src/services/lyricsSidecar';

const MTIME = 1_700_000_000_000;
const RAW = '[00:01.00]Primera linea\n[00:05.00]Segunda linea';
const PLAIN = 'Primera linea\nSegunda linea';

function sidecar(relativePath: string, fileSignature?: string): LyricsSidecarFile {
  const name = relativePath.split('/').pop() ?? relativePath;
  return {
    file: { name } as unknown as File,
    relativePath,
    fileSignature: fileSignature ?? `${name}::100::${MTIME}`,
  };
}

function track(overrides: Partial<SidecarTrack> & { id: string }): SidecarTrack {
  return { title: 'Tema', ...overrides };
}

describe('normalizeLyricsStem', () => {
  it('pairs an audio file with its sidecar regardless of punctuation and case', () => {
    expect(normalizeLyricsStem('01 - TEMA.flac')).toBe(normalizeLyricsStem('01 tema.lrc'));
  });
});

describe('selectLyricsSidecarCandidates', () => {
  it('matches a sidecar that sits next to the audio file', () => {
    const result = selectLyricsSidecarCandidates({
      tracks: [track({ id: 't', relativePath: 'Album/01.flac' })],
      sidecars: [sidecar('Album/01.lrc')],
    });

    expect(result).toHaveLength(1);
    expect(result[0].trackId).toBe('t');
    expect(result[0].sidecar.relativePath).toBe('Album/01.lrc');
    expect(result[0].mustReadText).toBe(true);
  });

  it('prefers the sidecar of its own folder over another album with the same stem', () => {
    const result = selectLyricsSidecarCandidates({
      tracks: [track({ id: 't', relativePath: 'Album/01.flac' })],
      sidecars: [sidecar('Otros/01.lrc'), sidecar('Album/01.lrc')],
    });

    expect(result.map((item) => item.sidecar.relativePath)).toEqual(['Album/01.lrc']);
  });

  it('falls back to a unique title stem for a track without a path', () => {
    const result = selectLyricsSidecarCandidates({
      tracks: [track({ id: 't', title: 'Tema' })],
      sidecars: [sidecar('Otros/tema.lrc')],
    });

    expect(result.map((item) => item.sidecar.relativePath)).toEqual(['Otros/tema.lrc']);
  });

  it('ignores an ambiguous stem', () => {
    const result = selectLyricsSidecarCandidates({
      tracks: [track({ id: 't', title: '01' })],
      sidecars: [sidecar('A/01.lrc'), sidecar('B/01.lrc')],
    });

    expect(result).toEqual([]);
  });

  it('does not reread a sidecar whose signature is already stored', () => {
    const current = sidecar('Album/01.lrc');
    const result = selectLyricsSidecarCandidates({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyrics: PLAIN,
          syncedLyrics: RAW,
          lyricsSidecarPath: 'album/01.lrc',
          lyricsSidecarSignature: current.fileSignature,
        }),
      ],
      sidecars: [current],
    });

    expect(result.map((item) => item.mustReadText)).toEqual([false]);
  });

  it('reads the text again when the sidecar was edited or copied', () => {
    const current = sidecar('Album/01.lrc', `01.lrc::140::${MTIME + 90_000}`);
    const result = selectLyricsSidecarCandidates({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyrics: PLAIN,
          syncedLyrics: RAW,
          lyricsSidecarPath: 'album/01.lrc',
          lyricsSidecarSignature: `01.lrc::100::${MTIME}`,
        }),
      ],
      sidecars: [current],
    });

    expect(result.map((item) => item.mustReadText)).toEqual([true]);
  });

  it('reads the text again when the track has no lyrics left', () => {
    const current = sidecar('Album/01.lrc');
    const result = selectLyricsSidecarCandidates({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyricsSidecarPath: 'album/01.lrc',
          lyricsSidecarSignature: current.fileSignature,
        }),
      ],
      sidecars: [current],
    });

    expect(result.map((item) => item.mustReadText)).toEqual([true]);
  });

  it('leaves tracks without a matching sidecar alone', () => {
    const result = selectLyricsSidecarCandidates({
      tracks: [
        track({ id: 'a', relativePath: 'Album/01.flac' }),
        track({ id: 'b', relativePath: 'Album/02.flac', lyrics: 'De la etiqueta' }),
      ],
      sidecars: [sidecar('Album/01.lrc')],
    });

    expect(result.map((item) => item.trackId)).toEqual(['a']);
  });
});

describe('selectLyricsSidecarRemovals', () => {
  it('clears the lyrics of a track whose sidecar was deleted', () => {
    const result = selectLyricsSidecarRemovals({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyrics: PLAIN,
          syncedLyrics: RAW,
          lyricsSource: 'offline',
          lyricsSidecarPath: 'album/01.lrc',
        }),
      ],
      sidecars: [],
    });

    expect(result).toEqual(['t']);
  });

  it('never clears lyrics that no sidecar supplied', () => {
    const result = selectLyricsSidecarRemovals({
      tracks: [track({ id: 't', relativePath: 'Album/01.flac', lyrics: 'De la etiqueta' })],
      sidecars: [],
    });

    expect(result).toEqual([]);
  });

  it('keeps the lyrics while another sidecar with the same stem exists', () => {
    const result = selectLyricsSidecarRemovals({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyricsSidecarPath: 'album/01.lrc',
        }),
      ],
      sidecars: [sidecar('Discos nuevos/01.lrc')],
    });

    expect(result).toEqual([]);
  });

  it('keeps lyrics that came from the online lookup', () => {
    const result = selectLyricsSidecarRemovals({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyrics: 'Letra en linea',
          lyricsSource: 'online',
          lyricsSidecarPath: 'album/01.lrc',
        }),
      ],
      sidecars: [],
    });

    expect(result).toEqual([]);
  });

  it('keeps the lyrics while the recorded sidecar path still exists', () => {
    // The track has no path of its own and its title no longer matches the
    // file name, so only the recorded path proves the sidecar is still there.
    const result = selectLyricsSidecarRemovals({
      tracks: [
        track({
          id: 't',
          title: 'Tema renombrado',
          lyricsSidecarPath: 'album/01.lrc',
        }),
      ],
      // Paths are normalized by the scan; the marker follows the same rule.
      sidecars: [sidecar('album/01.lrc')],
    });

    expect(result).toEqual([]);
  });

  it('keeps a track whose sidecar is still there', () => {
    const result = selectLyricsSidecarRemovals({
      tracks: [
        track({
          id: 't',
          relativePath: 'Album/01.flac',
          lyricsSidecarPath: 'album/01.lrc',
        }),
      ],
      sidecars: [sidecar('Album/01.lrc')],
    });

    expect(result).toEqual([]);
  });
});

describe('resolveLyricsSidecarUpdate', () => {
  it('attaches a new sidecar with its synced and plain text', () => {
    const current = sidecar('Album/01.lrc');
    const result = resolveLyricsSidecarUpdate({
      track: track({ id: 't', relativePath: 'Album/01.flac' }),
      sidecar: current,
      rawText: RAW,
    });

    expect(result).toEqual({
      trackId: 't',
      patch: {
        lyricsSidecarPath: 'Album/01.lrc',
        lyricsSidecarSignature: current.fileSignature,
        syncedLyrics: RAW,
        lyrics: PLAIN,
        lyricsSource: 'offline',
      },
    });
  });

  it('refreshes the text of an edited sidecar', () => {
    const current = sidecar('Album/01.lrc', `01.lrc::200::${MTIME + 90_000}`);
    const edited = '[00:01.00]Primera linea corregida';
    const result = resolveLyricsSidecarUpdate({
      track: track({ id: 't', lyrics: PLAIN, syncedLyrics: RAW, lyricsSidecarPath: 'album/01.lrc' }),
      sidecar: current,
      rawText: edited,
    });

    expect(result.patch.syncedLyrics).toBe(edited);
    expect(result.patch.lyrics).toBe('Primera linea corregida');
    expect(result.patch.lyricsSidecarSignature).toBe(current.fileSignature);
  });

  it('only updates the signature when a copy carries the same text', () => {
    const current = sidecar('Album/01.lrc', `01.lrc::100::${MTIME + 90_000}`);
    const result = resolveLyricsSidecarUpdate({
      track: track({ id: 't', lyrics: PLAIN, syncedLyrics: RAW, lyricsSidecarPath: 'album/01.lrc' }),
      sidecar: current,
      rawText: RAW,
    });

    expect(result.patch).toEqual({
      lyricsSidecarPath: 'Album/01.lrc',
      lyricsSidecarSignature: current.fileSignature,
    });
    expect('lyrics' in result.patch).toBe(false);
  });

  it('only updates the signature when the text was not read', () => {
    const current = sidecar('Album/01.lrc');
    const result = resolveLyricsSidecarUpdate({
      track: track({ id: 't', lyrics: PLAIN, syncedLyrics: RAW }),
      sidecar: current,
      rawText: null,
    });

    expect(result.patch).toEqual({
      lyricsSidecarPath: 'Album/01.lrc',
      lyricsSidecarSignature: current.fileSignature,
    });
  });
});
