import { describe, expect, it } from 'vitest';
import {
  id3TagSpan,
  parseFilenameArtistTitle,
  parseId3Metadata,
  parseLrcLyrics,
  stripLrcTimestamps,
} from '../src/utils/audioMetadata';

/** A minimal ID3v2.3 tag: the given frames, each encoded as plain ISO-8859-1. */
function id3v23(frames: { id: string; text: string }[]): Uint8Array {
  const bytes: number[] = [];
  for (const frame of frames) {
    const body = [0, ...new TextEncoder().encode(frame.text)];
    bytes.push(
      ...Array.from(frame.id, (char) => char.charCodeAt(0)),
      0,
      0,
      0,
      body.length,
      0,
      0,
      ...body
    );
  }
  const size = bytes.length;
  return new Uint8Array([
    0x49,
    0x44,
    0x33,
    3,
    0,
    0,
    (size >> 21) & 0x7f,
    (size >> 14) & 0x7f,
    (size >> 7) & 0x7f,
    size & 0x7f,
    ...bytes,
  ]);
}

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

describe('parseId3Metadata TRCK', () => {
  it('reads the disc number out of "number/total"', () => {
    const bytes = id3v23([{ id: 'TRCK', text: '07/16' }]);
    expect(parseId3Metadata(bytes).trackNo).toBe(7);
  });

  it('reads a bare number', () => {
    expect(parseId3Metadata(id3v23([{ id: 'TRCK', text: '13' }])).trackNo).toBe(13);
  });

  it('keeps the other frames alongside it', () => {
    const meta = parseId3Metadata(
      id3v23([
        { id: 'TIT2', text: 'Higher' },
        { id: 'TALB', text: 'Human Clay' },
        { id: 'TRCK', text: '13/16' },
      ])
    );
    expect(meta).toMatchObject({ title: 'Higher', album: 'Human Clay', trackNo: 13 });
  });

  it('leaves the number out when the tag has none or is not a count', () => {
    expect(parseId3Metadata(id3v23([{ id: 'TIT2', text: 'Higher' }])).trackNo).toBeUndefined();
    expect(parseId3Metadata(id3v23([{ id: 'TRCK', text: '0' }])).trackNo).toBeUndefined();
    expect(parseId3Metadata(id3v23([{ id: 'TRCK', text: 'A/B' }])).trackNo).toBeUndefined();
  });
});

describe('id3TagSpan', () => {
  it('measures the whole tag, header included', () => {
    const bytes = id3v23([{ id: 'TRCK', text: '7/16' }]);
    expect(id3TagSpan(bytes)).toBe(bytes.length);
  });

  it('is null when the bytes do not start with a tag', () => {
    expect(id3TagSpan(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it('tells a cut tag from one that simply has no TRCK', () => {
    // Art before the number is what makes a tag longer than the head a pass
    // reads first; the pass only rereads the file when the span is cut.
    const full = id3v23([
      { id: 'TIT2', text: 'Higher' },
      { id: 'TRCK', text: '13/16' },
    ]);
    const truncated = full.slice(0, 20);
    expect(parseId3Metadata(truncated).trackNo).toBeUndefined();
    expect(id3TagSpan(truncated)).toBeGreaterThan(truncated.length);

    const whole = id3v23([{ id: 'TIT2', text: 'Higher' }]);
    expect(id3TagSpan(whole)).toBeLessThanOrEqual(whole.length);
  });
});
