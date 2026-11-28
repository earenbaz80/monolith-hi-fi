/**
 * Decoding of `.lrc` sidecars.
 *
 * `File.text()` always decodes as UTF-8, and a lyrics file downloaded from a
 * lyric site is very often Windows-1252 (or Latin-1): every accented letter
 * then arrives as U+FFFD, so "Corazón" was shown as "Coraz�n" and the text was
 * saved that way. This decoder keeps UTF-8 as the default, honours the UTF-16
 * byte order marks, and falls back to Windows-1252 when the bytes are not valid
 * UTF-8 at all.
 */

const UTF16_LE_BOM = 0xff;
const UTF16_BE_BOM = 0xfe;

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';

  // A BOM is the only unambiguous signal a text file gives about its encoding.
  if (bytes.length >= 2) {
    if (bytes[0] === UTF16_LE_BOM && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    }
    if (bytes[0] === UTF16_BE_BOM && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    }
  }

  try {
    // `fatal` refuses to guess: invalid UTF-8 throws instead of silently
    // replacing every non-ASCII byte with U+FFFD.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      // Superset of Latin-1: it also maps the curly quotes and dashes that
      // show up in lyrics.
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      // Last resort: never fail the import over a broken sidecar.
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

/** Reads a `.lrc` (or any text file) with the same fallback. */
export async function readLyricsText(file: Blob): Promise<string> {
  return decodeTextBytes(new Uint8Array(await file.arrayBuffer()));
}
