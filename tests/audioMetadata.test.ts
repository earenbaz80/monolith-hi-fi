import { describe, expect, it } from 'vitest';
import {
  extractAudioMetadata,
  id3TagSpan,
  parseFilenameArtistTitle,
  parseFlacAlbumArtist,
  parseFlacGenre,
  parseFlacTrackNo,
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

/** One FLAC metadata block: type in the low 7 bits, last-block flag on top. */
function flacBlock(type: number, body: number[], last = false): number[] {
  const length = body.length;
  return [
    (last ? 0x80 : 0) | type,
    (length >>> 16) & 0xff,
    (length >>> 8) & 0xff,
    length & 0xff,
    ...body,
  ];
}

/** Vorbis comments store their lengths little endian, not like the block header. */
function le32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function vorbisComment(fields: string[], vendor = 'reference libFLAC 1.4.3'): number[] {
  const encoder = new TextEncoder();
  const vendorBytes = [...encoder.encode(vendor)];
  const body = [...le32(vendorBytes.length), ...vendorBytes, ...le32(fields.length)];
  for (const field of fields) {
    const bytes = [...encoder.encode(field)];
    body.push(...le32(bytes.length), ...bytes);
  }
  return body;
}

/** A FLAC file as far as the block list goes: magic, then the given blocks. */
function flac(blocks: number[][]): Uint8Array {
  return new Uint8Array([0x66, 0x4c, 0x61, 0x43, ...blocks.flat()]);
}

const STREAMINFO = new Array(34).fill(0);

/** A File of these bytes: the Blob typings take an ArrayBuffer, not a view. */
function fileOf(bytes: Uint8Array, name: string): File {
  return new File([bytes.slice().buffer as ArrayBuffer], name);
}

describe('parseFlacTrackNo', () => {
  it('reads TRACKNUMBER out of the VORBIS_COMMENT block', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['TRACKNUMBER=7']), true),
    ]);
    expect(parseFlacTrackNo(bytes)).toEqual({ trackNo: 7, cut: false });
  });

  it('takes the disc number out of "number/total" and ignores the key case', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['tracknumber=07/16']), true),
    ]);
    expect(parseFlacTrackNo(bytes).trackNo).toBe(7);
  });

  it('walks past the other blocks to reach the comments', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(6, [1, 2, 3, 4]),
      flacBlock(4, vorbisComment(['ALBUM=Human Clay', 'TRACKNUMBER=13']), true),
    ]);
    expect(parseFlacTrackNo(bytes).trackNo).toBe(13);
  });

  it('leaves the number out when the comments carry none', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['ALBUM=Human Clay', 'TRACKTOTAL=16']), true),
    ]);
    expect(parseFlacTrackNo(bytes)).toEqual({ cut: false });
  });

  it('marks a head that ends before the comment block, so the pass rereads', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(6, new Array(200).fill(1)),
      flacBlock(4, vorbisComment(['TRACKNUMBER=2']), true),
    ]);
    expect(parseFlacTrackNo(bytes.slice(0, 120))).toEqual({ cut: true });
  });

  it('marks a comment block cut in the middle instead of guessing', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['TRACKNUMBER=2']), true),
    ]);
    expect(parseFlacTrackNo(bytes.slice(0, bytes.length - 4))).toEqual({ cut: true });
  });

  it('ignores a file that is not FLAC', () => {
    expect(parseFlacTrackNo(id3v23([{ id: 'TRCK', text: '7' }]))).toEqual({ cut: false });
    expect(parseFlacTrackNo(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]))).toEqual({
      cut: false,
    });
  });
});

describe('parseId3Metadata TCON', () => {
  it('keeps the genre the tag states', () => {
    const bytes = id3v23([{ id: 'TCON', text: 'Ambient Techno' }]);
    expect(parseId3Metadata(bytes).genre).toBe('Ambient Techno');
  });

  it('leaves the genre out when the tag carries none', () => {
    expect(parseId3Metadata(id3v23([{ id: 'TIT2', text: 'Higher' }])).genre).toBeUndefined();
  });

  it('reads the genre of a picked file, and nothing when it has no tag', async () => {
    const tagged = fileOf(id3v23([{ id: 'TCON', text: 'Rock' }]), 'track.mp3');
    await expect(extractAudioMetadata(tagged)).resolves.toMatchObject({ genre: 'Rock' });
    const plain = fileOf(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]), 'track.wav');
    await expect(extractAudioMetadata(plain)).resolves.toEqual({});
  });

  it('reads the album artist the tag states', () => {
    const bytes = id3v23([{ id: 'TPE2', text: 'Varios Artistas' }]);
    expect(parseId3Metadata(bytes).albumArtist).toBe('Varios Artistas');
  });

  it('reads a FLAC genre through the same entry point', async () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['GENRE=Deep Dub']), true),
    ]);
    const file = fileOf(bytes, 'track.flac');
    await expect(extractAudioMetadata(file)).resolves.toMatchObject({ genre: 'Deep Dub' });
  });
});

describe('parseFlacGenre', () => {
  it('reads GENRE out of the VORBIS_COMMENT block', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['GENRE=Deep Dub', 'TRACKNUMBER=7']), true),
    ]);
    expect(parseFlacGenre(bytes)).toEqual({ genre: 'Deep Dub', cut: false });
  });

  it('leaves the genre out when the comments carry none', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['ALBUM=Human Clay']), true),
    ]);
    expect(parseFlacGenre(bytes)).toEqual({ cut: false });
  });

  it('marks a head that ends before the comment block', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(6, new Array(200).fill(1)),
      flacBlock(4, vorbisComment(['GENRE=Rock']), true),
    ]);
    expect(parseFlacGenre(bytes.slice(0, 120))).toEqual({ cut: true });
  });
});

describe('parseFlacAlbumArtist', () => {
  it('reads ALBUMARTIST out of the VORBIS_COMMENT block', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['ALBUMARTIST=Varios Artistas']), true),
    ]);
    expect(parseFlacAlbumArtist(bytes)).toEqual({
      albumArtist: 'Varios Artistas',
      cut: false,
    });
  });

  it('also takes the key written with a space', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['ALBUM ARTIST=Coldplay']), true),
    ]);
    expect(parseFlacAlbumArtist(bytes).albumArtist).toBe('Coldplay');
  });

  it('leaves it out when the comments carry none', () => {
    const bytes = flac([
      flacBlock(0, STREAMINFO),
      flacBlock(4, vorbisComment(['GENRE=Rock']), true),
    ]);
    expect(parseFlacAlbumArtist(bytes)).toEqual({ cut: false });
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
