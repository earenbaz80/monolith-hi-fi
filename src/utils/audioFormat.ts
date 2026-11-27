/**
 * Reads the real format of an audio file from its header.
 *
 * Web Audio always runs at the rate of its AudioContext, and `decodeAudioData`
 * resamples to that rate, so the only way to keep a hi-res file hi-res is to
 * know its native rate *before* playing it. The container/codec and bit depth
 * also come from here: the UI used to label every import "32-bit" because that
 * is the decode depth, not what the file carries.
 */
export interface AudioFormatInfo {
  /** Container or codec shown to the user (WAV, FLAC, ALAC, MP3, AAC, OGG, OPUS, AIFF, DSF). */
  format: string;
  /** Native sample rate in Hz. */
  sampleRate: number;
  /** Bits per sample for lossless sources; null when the codec has none. */
  bitDepth: number | null;
  lossless: boolean;
}

/** Headers live at the start; 256 KiB also covers an MP4 moov box after a big ID3 tag. */
const HEADER_BYTES = 256 * 1024;

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const code = bytes[offset + i];
    if (code === undefined) return out;
    out += String.fromCharCode(code);
  }
  return out;
}

function indexOfAscii(bytes: Uint8Array, needle: string, from = 0): number {
  const limit = bytes.length - needle.length;
  for (let i = from; i <= limit; i++) {
    let match = true;
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

function u16le(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u16be(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)) +
    bytes[offset + 3] * 0x1000000
  );
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] * 0x1000000 +
    ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3])
  );
}

/** 80-bit IEEE 754 extended float, used by AIFF for the sample rate. */
function extendedFloat80(bytes: Uint8Array, offset: number): number {
  const exponent = ((bytes[offset] & 0x7f) << 8) | bytes[offset + 1];
  let mantissa = 0;
  for (let i = 0; i < 8; i++) {
    mantissa = mantissa * 256 + bytes[offset + 2 + i];
  }
  if (exponent === 0 && mantissa === 0) return 0;
  const sign = bytes[offset] & 0x80 ? -1 : 1;
  return sign * mantissa * Math.pow(2, exponent - 16383 - 63);
}

function parseWav(bytes: Uint8Array): AudioFormatInfo | null {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') return null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, 4);
    const size = u32le(bytes, offset + 4);
    if (id === 'fmt ' && offset + 24 <= bytes.length) {
      const tag = u16le(bytes, offset + 8);
      const sampleRate = u32le(bytes, offset + 12);
      // WAVE_FORMAT_EXTENSIBLE keeps the real depth in validBitsPerSample.
      const bitDepth =
        tag === 0xfffe && size >= 26 ? u16le(bytes, offset + 26) : u16le(bytes, offset + 22);
      const lossless = tag === 1 || tag === 3 || tag === 0xfffe;
      return { format: 'WAV', sampleRate, bitDepth: bitDepth || null, lossless };
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

function parseAiff(bytes: Uint8Array): AudioFormatInfo | null {
  const form = ascii(bytes, 8, 4);
  if (ascii(bytes, 0, 4) !== 'FORM' || (form !== 'AIFF' && form !== 'AIFC')) return null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, 4);
    const size = u32be(bytes, offset + 4);
    if (id === 'COMM' && offset + 26 <= bytes.length) {
      const bitDepth = u16be(bytes, offset + 14);
      const sampleRate = Math.round(extendedFloat80(bytes, offset + 16));
      return { format: form === 'AIFC' ? 'AIFC' : 'AIFF', sampleRate, bitDepth: bitDepth || null, lossless: true };
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

function parseFlac(bytes: Uint8Array): AudioFormatInfo | null {
  if (ascii(bytes, 0, 4) !== 'fLaC') return null;
  // The first metadata block is STREAMINFO (type 0) and it starts right after
  // the marker: 4 bytes of block header, then 34 bytes of stream info.
  const base = 8;
  if (bytes.length < base + 18) return null;
  const sampleRate = (bytes[base + 10] << 12) | (bytes[base + 11] << 4) | (bytes[base + 12] >> 4);
  const bitDepth = (((bytes[base + 12] & 0x01) << 4) | (bytes[base + 13] >> 4)) + 1;
  return { format: 'FLAC', sampleRate, bitDepth, lossless: true };
}

function parseMp3(bytes: Uint8Array): AudioFormatInfo | null {
  let offset = 0;
  if (ascii(bytes, 0, 3) === 'ID3') {
    const size =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    offset = 10 + size + (bytes[5] & 0x10 ? 10 : 0);
  }
  const limit = Math.min(bytes.length, offset + 64 * 1024);
  for (let i = offset; i + 4 <= limit; i++) {
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (bytes[i + 1] >> 3) & 0x03;
    const layer = (bytes[i + 1] >> 1) & 0x03;
    const rateIndex = (bytes[i + 2] >> 2) & 0x03;
    if (version === 1 || layer === 0 || rateIndex === 3) continue;
    const base = [44100, 48000, 32000][rateIndex];
    const divisor = version === 3 ? 1 : version === 2 ? 2 : 4;
    return { format: 'MP3', sampleRate: Math.round(base / divisor), bitDepth: null, lossless: false };
  }
  return null;
}

function parseOgg(bytes: Uint8Array): AudioFormatInfo | null {
  if (ascii(bytes, 0, 4) !== 'OggS') return null;
  if (indexOfAscii(bytes, 'OpusHead') >= 0) {
    // Opus always decodes at 48 kHz regardless of the original rate.
    return { format: 'OPUS', sampleRate: 48000, bitDepth: null, lossless: false };
  }
  const vorbis = indexOfAscii(bytes, 'vorbis');
  if (vorbis >= 0 && vorbis + 15 < bytes.length) {
    // Identification packet: 0x01 'vorbis' version(4) channels(1) rate(4 LE).
    const sampleRate = u32le(bytes, vorbis + 11);
    return { format: 'OGG', sampleRate, bitDepth: null, lossless: false };
  }
  return null;
}

function parseMp4(bytes: Uint8Array): AudioFormatInfo | null {
  if (ascii(bytes, 4, 4) !== 'ftyp') return null;
  const alac = indexOfAscii(bytes, 'alac');
  const mdhd = indexOfAscii(bytes, 'mdhd');
  let sampleRate = 0;
  if (mdhd >= 0) {
    const version = bytes[mdhd + 4];
    sampleRate = version === 1 ? u32be(bytes, mdhd + 24) : u32be(bytes, mdhd + 16);
  }
  if (alac >= 0) {
    // ALACSpecificConfig: frameLength(4) compatibleVersion(1) bitDepth(1) ...
    const bitDepth = bytes[alac + 13] || null;
    const alacRate = u32be(bytes, alac + 28);
    return {
      format: 'ALAC',
      sampleRate: alacRate || sampleRate,
      bitDepth,
      lossless: true,
    };
  }
  return { format: 'AAC', sampleRate, bitDepth: null, lossless: false };
}

function parseDsf(bytes: Uint8Array): AudioFormatInfo | null {
  if (ascii(bytes, 0, 4) !== 'DSD ' || bytes.length < 44) return null;
  // 'DSD ' + chunk size(8) + 'fmt ' + chunk size(8) + version, format id,
  // channel type, channel count, then the sampling frequency in Hz.
  const sampleRate = u32le(bytes, 40);
  return { format: 'DSF', sampleRate, bitDepth: 1, lossless: true };
}

/** Parses the first bytes of a file. Returns null when the header is unknown. */
export function parseAudioFormatHeader(bytes: Uint8Array): AudioFormatInfo | null {
  if (bytes.length < 12) return null;
  const parsed =
    parseWav(bytes) ?? parseFlac(bytes) ?? parseAiff(bytes) ?? parseMp3(bytes) ??
    parseOgg(bytes) ?? parseMp4(bytes) ?? parseDsf(bytes);
  if (!parsed) return null;
  // DSD streams run at 2.8/5.6/11.2/22.5 MHz with 1-bit samples, far above PCM.
  const maxRate = parsed.bitDepth === 1 ? 24000000 : 768000;
  if (!Number.isFinite(parsed.sampleRate) || parsed.sampleRate < 8000 || parsed.sampleRate > maxRate) {
    return null;
  }
  return parsed;
}

export async function readAudioFormat(source: Blob): Promise<AudioFormatInfo | null> {
  try {
    const head = await source.slice(0, HEADER_BYTES).arrayBuffer();
    return parseAudioFormatHeader(new Uint8Array(head));
  } catch {
    return null;
  }
}

/** Text for the UI: "24-bit" for lossless, "lossy" for formats without bit depth. */
export function formatBitDepthLabel(info: AudioFormatInfo | null): string {
  if (!info) return '32-bit';
  return info.bitDepth ? `${info.bitDepth}-bit` : 'lossy';
}

/** Text for the UI: the file's own rate, rounded the way the deck shows it. */
export function formatSampleRateLabel(sampleRate: number | null | undefined): string | null {
  if (!sampleRate || !Number.isFinite(sampleRate) || sampleRate < 8000) return null;
  return `${Math.round(sampleRate / 1000)} kHz`;
}
