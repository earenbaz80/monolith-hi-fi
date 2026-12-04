export interface ExtractedAudioMetadata {
  title?: string;
  artist?: string;
  album?: string;
  /** Track number on its disc, as the tags state it (`TRCK "7/16"` gives 7). */
  trackNo?: number;
  coverUrl?: string;
  coverBlob?: Blob;
  /** Size of the embedded picture, even when no Blob was created for it. */
  coverBytes?: number;
  lyrics?: string;
  syncedLyrics?: string;
}

export interface LyricLine {
  time: number; // seconds
  text: string;
}

function decodeId3Text(bytes: Uint8Array, encoding: number): string {
  if (bytes.length === 0) return '';
  try {
    if (encoding === 0) {
      return new TextDecoder('iso-8859-1').decode(bytes).replace(/\0+$/g, '').trim();
    }
    if (encoding === 1) {
      // UTF-16 with BOM
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(bytes.subarray(2)).replace(/\0+$/g, '').trim();
      }
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(bytes.subarray(2)).replace(/\0+$/g, '').trim();
      }
      return new TextDecoder('utf-16le').decode(bytes).replace(/\0+$/g, '').trim();
    }
    if (encoding === 2) {
      return new TextDecoder('utf-16be').decode(bytes).replace(/\0+$/g, '').trim();
    }
    return new TextDecoder('utf-8').decode(bytes).replace(/\0+$/g, '').trim();
  } catch {
    return new TextDecoder().decode(bytes).replace(/\0+$/g, '').trim();
  }
}

/**
 * Bytes the ID3v2 tag occupies, header included, or null when the bytes do not
 * start with one.
 *
 * A tag pass uses it to tell two silences apart: a tag that ends inside the head
 * it read carries no number, while a tag cut by that head may still have the
 * frame further in, behind the art.
 */
export function id3TagSpan(bytes: Uint8Array): number | null {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
    return null;
  }
  return (
    10 +
    (((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f))
  );
}

/**
 * `TRCK` carries either the number alone ("7") or the number and the disc total
 * ("7/16"): the disc number is the part before the slash. Anything that is not a
 * positive count is dropped rather than stored as 0.
 */
function parseId3TrackNo(text: string): number | undefined {
  const [number] = text.split('/');
  const parsed = Number.parseInt(number.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1000 ? parsed : undefined;
}

function findNullTerminator(bytes: Uint8Array, start: number, encoding: number): number {
  if (encoding === 1 || encoding === 2) {
    let p = start;
    while (p + 1 < bytes.length) {
      if (bytes[p] === 0 && bytes[p + 1] === 0) {
        return p + 2;
      }
      p += 2;
    }
    return bytes.length;
  }
  let p = start;
  while (p < bytes.length && bytes[p] !== 0) {
    p++;
  }
  return Math.min(bytes.length, p + 1);
}

export function parseLrcLyrics(lrcText: string): LyricLine[] {
  const lines = lrcText.split(/\r?\n/);
  const parsed: LyricLine[] = [];
  const timeTagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of lines) {
    const matches = [...rawLine.matchAll(timeTagRegex)];
    if (matches.length === 0) continue;
    const text = rawLine.replace(timeTagRegex, '').trim();
    for (const m of matches) {
      const minutes = parseInt(m[1], 10);
      const seconds = parseInt(m[2], 10);
      const fracStr = m[3] || '0';
      const millis =
        fracStr.length === 3
          ? parseInt(fracStr, 10) / 1000
          : fracStr.length === 2
            ? parseInt(fracStr, 10) / 100
            : parseInt(fracStr, 10) / 10;
      const time = minutes * 60 + seconds + millis;
      if (Number.isFinite(time)) {
        parsed.push({ time, text: text || '···' });
      }
    }
  }

  return parsed.sort((a, b) => a.time - b.time);
}

export function stripLrcTimestamps(lrcText: string): string {
  return lrcText
    .split(/\r?\n/)
    .map((line) => line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim())
    .filter((line) => !/^\[(ar|ti|al|by|offset):/i.test(line))
    .join('\n')
    .trim();
}

export function parseFilenameArtistTitle(filename: string): { artist?: string; title: string } {
  const base = filename
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/^\d{1,3}\s*[-._)]\s*/, '')
    .trim();

  const dashParts = base.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    const artist = dashParts[0].trim();
    const title = dashParts.slice(1).join(' - ').trim();
    if (artist && title) {
      return { artist, title };
    }
  }

  return { title: base || filename };
}

/**
 * ID3v2 frames of an audio header, as plain bytes.
 *
 * The browser turns any Blob it is handed above a small quota into a file in
 * blob_storage; a tag pass over thousands of files handed it one per file and
 * grew that folder to gigabytes. This entry point keeps the pass on typed
 * arrays the whole way.
 */
export function parseId3Metadata(
  bytes: Uint8Array,
  options: {
    /**
     * Largest cover worth turning into a Blob. A browser keeps every object URL
     * it hands out, so a pass over a library with art in every file needs a
     * ceiling; omit it for a single file, which has no such budget.
     */
    maxCoverBytes?: number;
  } = {}
): ExtractedAudioMetadata {
  const result: ExtractedAudioMetadata = {};

  try {
    if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
      return result;
    }

    const version = bytes[3];
    const tagSize = (id3TagSpan(bytes) ?? 0) - 10;
    const limit = Math.min(bytes.length, 10 + tagSize);
    let offset = 10;

    // Skip extended header if present (flag bit 6 = 0x40)
    if ((bytes[5] & 0x40) !== 0 && offset + 4 < limit) {
      const extSize =
        version === 4
          ? ((bytes[offset] & 0x7f) << 21) |
            ((bytes[offset + 1] & 0x7f) << 14) |
            ((bytes[offset + 2] & 0x7f) << 7) |
            (bytes[offset + 3] & 0x7f)
          : (bytes[offset] << 24) |
            (bytes[offset + 1] << 16) |
            (bytes[offset + 2] << 8) |
            bytes[offset + 3];
      offset += version === 4 ? extSize : 4 + extSize;
    }

    while (offset + 10 < limit) {
      const frameId = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      );
      if (frameId === '\0\0\0\0') break;

      const frameSize =
        version === 4
          ? ((bytes[offset + 4] & 0x7f) << 21) |
            ((bytes[offset + 5] & 0x7f) << 14) |
            ((bytes[offset + 6] & 0x7f) << 7) |
            (bytes[offset + 7] & 0x7f)
          : (bytes[offset + 4] << 24) |
            (bytes[offset + 5] << 16) |
            (bytes[offset + 6] << 8) |
            bytes[offset + 7];

      if (frameSize <= 0 || offset + 10 + frameSize > limit) break;

      const start = offset + 10;
      const end = start + frameSize;

      if (frameId === 'TIT2' || frameId === 'TPE1' || frameId === 'TALB' || frameId === 'TRCK') {
        const encoding = bytes[start];
        const text = decodeId3Text(bytes.subarray(start + 1, end), encoding);
        if (text) {
          if (frameId === 'TIT2') result.title = text;
          if (frameId === 'TPE1') result.artist = text;
          if (frameId === 'TALB') result.album = text;
          if (frameId === 'TRCK') result.trackNo = parseId3TrackNo(text);
        }
      } else if (frameId === 'USLT' && frameSize > 5) {
        const encoding = bytes[start];
        // start+1..start+4 is 3-byte language code
        const lyricsStart = findNullTerminator(bytes.subarray(0, end), start + 4, encoding);
        if (lyricsStart < end) {
          const rawLyrics = decodeId3Text(bytes.subarray(lyricsStart, end), encoding);
          if (rawLyrics) {
            if (/\[\d{1,3}:\d{2}/.test(rawLyrics)) {
              result.syncedLyrics = rawLyrics;
              result.lyrics = stripLrcTimestamps(rawLyrics);
            } else {
              result.lyrics = rawLyrics;
            }
          }
        }
      } else if (frameId === 'APIC' && result.coverBytes === undefined) {
        const encoding = bytes[start];
        let p = start + 1;
        let mime = '';
        while (p < end && bytes[p] !== 0) {
          mime += String.fromCharCode(bytes[p++]);
        }
        p++; // skip null after mime
        p++; // skip picture type byte
        p = findNullTerminator(bytes.subarray(0, end), p, encoding);
        if (p < end) {
          result.coverBytes = end - p;
          const allowed =
            options.maxCoverBytes === undefined || result.coverBytes <= options.maxCoverBytes;
          if (allowed) {
            const imgBytes = bytes.slice(p, end);
            const blob = new Blob([imgBytes], { type: mime || 'image/jpeg' });
            result.coverBlob = blob;
            result.coverUrl = URL.createObjectURL(blob);
          }
        }
      }

      offset += 10 + frameSize;
    }
  } catch {
    return result;
  }

  return result;
}

/** Tags of a file whose first two mebibytes are available as bytes. */
export async function extractAudioMetadata(file: File): Promise<ExtractedAudioMetadata> {
  try {
    const slice = await file.slice(0, 2 * 1024 * 1024).arrayBuffer();
    return parseId3Metadata(new Uint8Array(slice));
  } catch {
    return {};
  }
}
