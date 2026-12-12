import { describe, expect, it } from 'vitest';
import type { Track } from '../src/types/audio';
import { coverChangeReaches } from '../src/utils/coverTargets';

function track(fields: Partial<Track> = {}): Track {
  return {
    id: 'row',
    title: 'Song',
    artist: 'Artista A',
    album: 'Back to the 90s',
    albumArtist: 'Various Artists',
    duration: 180,
    format: 'MP3',
    sampleRate: '44.1 kHz',
    bitDepth: '16 bit',
    genre: 'Pop',
    notes: '',
    sourceType: 'file',
    ...fields,
  } as Track;
}

const source = track({ id: 'source', localCoverKey: 'key-a', coverUrl: 'blob:a' });

describe('coverChangeReaches', () => {
  it('always reaches the row the action started on', () => {
    expect(coverChangeReaches(source, source)).toBe(true);
  });

  it('fills a row of the same record that shows no picture', () => {
    const empty = track({ id: 'other', coverUrl: undefined });
    expect(coverChangeReaches(source, empty)).toBe(true);
  });

  it('never fills a row that already shows a picture', () => {
    const filled = track({ id: 'other', coverUrl: 'blob:b' });
    expect(coverChangeReaches(source, filled)).toBe(false);
  });

  it('keeps one artist of a compilation away from another', () => {
    const other = track({ id: 'other', artist: 'Artista B', coverUrl: undefined });
    expect(coverChangeReaches(source, other)).toBe(false);
  });

  it('reaches a row of the record that shows the same picture', () => {
    const twin = track({ id: 'twin', localCoverKey: 'key-a', coverUrl: 'blob:other' });
    expect(coverChangeReaches(source, twin, { replace: true })).toBe(true);
  });

  it('never touches a row of the record that shows another picture', () => {
    const different = track({ id: 'different', localCoverKey: 'key-b', coverUrl: 'blob:b' });
    expect(coverChangeReaches(source, different, { replace: true })).toBe(false);
  });

  it('matches by address when the library holds no key', () => {
    const keyless = track({ id: 'keyless', coverUrl: 'https://img.example/a.jpg' });
    const sameUrl = track({ id: 'same', coverUrl: 'https://img.example/a.jpg' });
    const otherUrl = track({ id: 'other', coverUrl: 'https://img.example/b.jpg' });
    expect(coverChangeReaches(keyless, sameUrl, { replace: true })).toBe(true);
    expect(coverChangeReaches(keyless, otherUrl, { replace: true })).toBe(false);
  });

  it('reaches every file of a disc, even when each one shows its own art', () => {
    const otherArtist = track({
      id: 'other',
      artist: 'Artista B',
      localCoverKey: 'key-b',
      coverUrl: 'blob:b',
    });
    expect(coverChangeReaches(source, otherArtist, { replace: true, layout: 'disc' })).toBe(true);
  });

  it('still keeps another album out of a disc replacement', () => {
    const otherAlbum = track({ id: 'other', album: 'Otro disco', localCoverKey: 'key-b' });
    expect(coverChangeReaches(source, otherAlbum, { replace: true, layout: 'disc' })).toBe(false);
  });

  it('spreads nothing from an album with no real name', () => {
    const unknown = track({ id: 'unknown', album: 'Unknown Album', localCoverKey: 'key-a' });
    const sibling = track({ id: 'sibling', album: 'Unknown Album', coverUrl: undefined });
    expect(coverChangeReaches(unknown, sibling, { layout: 'disc' })).toBe(false);
    expect(coverChangeReaches(unknown, sibling, { replace: true, layout: 'disc' })).toBe(false);
  });

  it('fills an empty row of a disc even when another artist owns it', () => {
    const otherArtist = track({ id: 'other', artist: 'Artista B', coverUrl: undefined });
    expect(coverChangeReaches(source, otherArtist, { layout: 'disc' })).toBe(true);
  });

  it('never overwrites a row that already shows a picture, even on a disc', () => {
    const otherArtist = track({ id: 'other', artist: 'Artista B', coverUrl: 'blob:b' });
    expect(coverChangeReaches(source, otherArtist, { layout: 'disc' })).toBe(false);
  });
});
