import { describe, expect, it } from 'vitest';
import { formatBitDepthLabel, formatSampleRateLabel, parseAudioFormatHeader } from '../src/utils/audioFormat';

type BytePart = number | number[] | string | Uint8Array;

function bytes(parts: BytePart[]): Uint8Array {
  const out: number[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      for (let i = 0; i < part.length; i++) out.push(part.charCodeAt(i));
    } else if (typeof part === 'number') {
      out.push(part);
    } else if (part instanceof Uint8Array) {
      out.push(...part);
    } else {
      out.push(...part);
    }
  }
  return new Uint8Array(out);
}

const le32 = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff];
const le16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];
const be32 = (value: number) => [(value >> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
const be16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];

function wavHeader(sampleRate: number, bitDepth: number, tag = 1, extensibleBits?: number): Uint8Array {
  const fmt = [
    ...le16(tag), ...le16(2), ...le32(sampleRate), ...le32(sampleRate * 6), ...le16(6), ...le16(bitDepth),
  ];
  if (extensibleBits !== undefined) {
    fmt.push(...le16(22), ...le16(extensibleBits), ...le32(3), ...le16(2), ...le16(extensibleBits), ...le32(0));
  }
  return bytes(['RIFF', ...le32(1000), 'WAVE', 'fmt ', ...le32(fmt.length), fmt, 'data', ...le32(0)]);
}

function flacHeader(sampleRate: number, bitDepth: number): Uint8Array {
  const streamInfo = new Uint8Array(34);
  streamInfo[0] = 0x10;
  streamInfo[1] = 0x00;
  streamInfo[2] = 0x10;
  streamInfo[10] = (sampleRate >> 12) & 0xff;
  streamInfo[11] = (sampleRate >> 4) & 0xff;
  streamInfo[12] = ((sampleRate & 0x0f) << 4) | ((2 - 1) << 1) | ((bitDepth - 1) >> 4);
  streamInfo[13] = ((bitDepth - 1) & 0x0f) << 4;
  return bytes(['fLaC', [0x80, 0x00, 0x00, 0x22], streamInfo]);
}

function aiffHeader(sampleRate: number, bitDepth: number): Uint8Array {
  const log2 = Math.floor(Math.log2(sampleRate));
  const mantissa = BigInt(sampleRate) * (1n << BigInt(63 - log2));
  const mantissaBytes: number[] = [];
  for (let shift = 56n; shift >= 0n; shift -= 8n) {
    mantissaBytes.push(Number((mantissa >> shift) & 0xffn));
  }
  const comm = [...be16(2), ...be32(1000), ...be16(bitDepth), ...be16(16383 + log2), ...mantissaBytes];
  return bytes(['FORM', ...be32(2000), 'AIFF', 'COMM', ...be32(comm.length), comm]);
}

describe('parseAudioFormatHeader', () => {
  it('reads a 96 kHz 24-bit WAV', () => {
    expect(parseAudioFormatHeader(wavHeader(96000, 24))).toEqual({
      format: 'WAV',
      sampleRate: 96000,
      bitDepth: 24,
      lossless: true,
    });
  });

  it('reads a 44.1 kHz 16-bit WAV', () => {
    const info = parseAudioFormatHeader(wavHeader(44100, 16));
    expect(info?.sampleRate).toBe(44100);
    expect(info?.bitDepth).toBe(16);
  });

  it('reads WAVE_FORMAT_EXTENSIBLE valid bits and float WAV', () => {
    const info = parseAudioFormatHeader(wavHeader(192000, 32, 0xfffe, 24));
    expect(info?.lossless).toBe(true);
    expect(info?.bitDepth).toBe(24);
    expect(info?.sampleRate).toBe(192000);

    const float = parseAudioFormatHeader(wavHeader(48000, 32, 3));
    expect(float?.lossless).toBe(true);
    expect(float?.bitDepth).toBe(32);
  });

  it('reads FLAC STREAMINFO', () => {
    expect(parseAudioFormatHeader(flacHeader(44100, 16))).toEqual({
      format: 'FLAC',
      sampleRate: 44100,
      bitDepth: 16,
      lossless: true,
    });
    const hires = parseAudioFormatHeader(flacHeader(192000, 24));
    expect(hires?.sampleRate).toBe(192000);
    expect(hires?.bitDepth).toBe(24);
  });

  it('reads AIFF COMM', () => {
    const info = parseAudioFormatHeader(aiffHeader(44100, 16));
    expect(info?.format).toBe('AIFF');
    expect(info?.sampleRate).toBe(44100);
    expect(info?.bitDepth).toBe(16);
    expect(info?.lossless).toBe(true);
  });

  it('skips an ID3 tag and reads the MP3 frame rate', () => {
    const id3 = ['ID3', [4, 0, 0, 0, 0, 0, 0]];
    const frame = [0xff, 0xfb, 0x90, 0x64];
    const info = parseAudioFormatHeader(bytes([...id3, ...frame, [0, 0, 0, 0]]));
    expect(info).toEqual({ format: 'MP3', sampleRate: 44100, bitDepth: null, lossless: false });
  });

  it('reads Ogg Opus as 48 kHz lossy', () => {
    const info = parseAudioFormatHeader(bytes(['OggS', [0, 2], 'OpusHead', [1, 2, 0, 0, 128, 187, 0, 0, 0, 0, 0, 0]]));
    expect(info).toEqual({ format: 'OPUS', sampleRate: 48000, bitDepth: null, lossless: false });
  });

  it('reads an ALAC box inside an MP4 container', () => {
    const ftyp = [0, 0, 0, 0x18, ...Array.from('ftypM4A ').map((c) => c.charCodeAt(0)), 0, 0, 0, 0];
    const mdhd = [0, 0, 0, 0x20, ...Array.from('mdhd').map((c) => c.charCodeAt(0)), 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, ...be32(96000), 0, 0, 0, 0];
    const alac = [
      0, 0, 0, 0x50, ...Array.from('alac').map((c) => c.charCodeAt(0)),
      0, 0, 0, 0, // version + flags
      0, 0, 0, 0x02, // frameLength
      0, // compatibleVersion
      24, // bitDepth
      40, 10, 14, // pb, mb, kb
      2, // channels
      0, 0, // maxRun
      0, 0, 0, 0, // maxFrameBytes
      0, 0, 0, 0, // avgBitRate
      ...be32(96000), // sampleRate
    ];
    const info = parseAudioFormatHeader(bytes([...ftyp, ...mdhd, ...alac]));
    expect(info?.format).toBe('ALAC');
    expect(info?.sampleRate).toBe(96000);
    expect(info?.bitDepth).toBe(24);
    expect(info?.lossless).toBe(true);
  });

  it('reads a DSF header as 1-bit', () => {
    const info = parseAudioFormatHeader(
      bytes(['DSD ', [28, 0, 0, 0, 0, 0, 0, 0], 'fmt ', [52, 0, 0, 0, 0, 0, 0, 0],
        [1, 0, 0, 0], [0, 0, 0, 0], [2, 0, 0, 0], [2, 0, 0, 0], ...le32(2822400)])
    );
    expect(info?.format).toBe('DSF');
    expect(info?.sampleRate).toBe(2822400);
    expect(info?.bitDepth).toBe(1);
  });

  it('returns null for unknown headers and implausible rates', () => {
    expect(parseAudioFormatHeader(bytes(['hello world, not audio']))).toBeNull();
    expect(parseAudioFormatHeader(wavHeader(0, 16))).toBeNull();
  });
});

describe('UI labels', () => {
  it('shows real bits for lossless and "lossy" otherwise', () => {
    expect(formatBitDepthLabel({ format: 'FLAC', sampleRate: 96000, bitDepth: 24, lossless: true })).toBe('24-bit');
    expect(formatBitDepthLabel({ format: 'MP3', sampleRate: 44100, bitDepth: null, lossless: false })).toBe('lossy');
    expect(formatBitDepthLabel(null)).toBe('32-bit');
  });

  it('rounds the native rate the way the deck shows it', () => {
    expect(formatSampleRateLabel(96000)).toBe('96 kHz');
    expect(formatSampleRateLabel(44100)).toBe('44 kHz');
    expect(formatSampleRateLabel(null)).toBeNull();
  });
});
