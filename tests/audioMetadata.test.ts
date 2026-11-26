import { describe, expect, it } from 'vitest';
import {
  parseFilenameArtistTitle,
  parseLrcLyrics,
  stripLrcTimestamps,
} from '../src/utils/audioMetadata';

describe('parseLrcLyrics', () => {
  it('parses timestamps and text in order', () => {
    const lines = parseLrcLyrics('[00:08.50]Cuarenta\n[00:17.20]Aluminio\n[01:04.20]Enciende');
    expect(lines).toEqual([
      { time: 8.5, text: 'Cuarenta' },
      { time: 17.2, text: 'Aluminio' },
      { time: 64.2, text: 'Enciende' },
    ]);
  });

  it('supports several timestamps on one line', () => {
    const lines = parseLrcLyrics('[00:10.00][01:20.00]Chorus');
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => line.time)).toEqual([10, 80]);
  });

  it('handles one, two and three digit fractions', () => {
    const lines = parseLrcLyrics('[00:01.5]A\n[00:02.50]B\n[00:03.500]C');
    expect(lines.map((line) => line.time)).toEqual([1.5, 2.5, 3.5]);
  });

  it('sorts out-of-order lines', () => {
    const lines = parseLrcLyrics('[00:20.00]Later\n[00:05.00]Earlier');
    expect(lines[0].text).toBe('Earlier');
  });

  it('ignores lines without timestamps', () => {
    expect(parseLrcLyrics('no tags here')).toEqual([]);
  });
});

describe('stripLrcTimestamps', () => {
  it('removes tags and metadata header but keeps the text', () => {
    const lrc = '[ar:Artist]\n[00:01.00]First\n[00:02.50]Second';
    expect(stripLrcTimestamps(lrc)).toBe('First\nSecond');
  });
});

describe('parseFilenameArtistTitle', () => {
  it('splits "Artist - Title"', () => {
    expect(parseFilenameArtistTitle('Kenji Sato - Tokyo Overcast.mp3')).toEqual({
      artist: 'Kenji Sato',
      title: 'Tokyo Overcast',
    });
  });

  it('drops a leading track number', () => {
    expect(parseFilenameArtistTitle('01 - Signal Orange.flac')).toEqual({
      title: 'Signal Orange',
    });
  });

  it('falls back to the whole name as title', () => {
    expect(parseFilenameArtistTitle('NORDIC CHASSIS.wav')).toEqual({ title: 'NORDIC CHASSIS' });
  });

  it('replaces underscores with spaces', () => {
    expect(parseFilenameArtistTitle('cyber_autumn.mp3')).toEqual({ title: 'cyber autumn' });
  });
});
