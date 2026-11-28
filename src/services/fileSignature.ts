/**
 * Identity of an imported file.
 *
 * The signature is `name::size::lastModified`. Size alone was not enough: a
 * re-encoded or re-tagged file keeps its name, so every scan considered it the
 * same file and the library never picked the new version up.
 *
 * Signatures written before `lastModified` was added have two segments
 * (`name::size`). They are still parsed, and compared by name + size, so the
 * first scan after the upgrade rewrites them in place instead of treating the
 * whole library as new files.
 */

export interface FileSignatureParts {
  name: string;
  size: number;
  /** Absent for signatures written before lastModified was part of them. */
  mtime?: number;
}

const NUMERIC = /^\d+$/;

/**
 * Parses from the right: the two trailing numeric segments are size and mtime
 * for current signatures, and only size for legacy ones. Parsing from the left
 * would break on file names that contain `::`.
 */
export function parseFileSignature(signature: string): FileSignatureParts | null {
  if (!signature) return null;
  const parts = signature.split('::');
  if (parts.length < 2) return null;

  const last = parts[parts.length - 1];
  if (!NUMERIC.test(last)) return null;

  if (parts.length >= 3) {
    const sizePart = parts[parts.length - 2];
    if (NUMERIC.test(sizePart)) {
      return {
        name: parts.slice(0, -2).join('::'),
        size: Number(sizePart),
        mtime: Number(last),
      };
    }
  }

  return { name: parts.slice(0, -1).join('::'), size: Number(last) };
}

export function isLegacyFileSignature(signature: string): boolean {
  const parsed = parseFileSignature(signature);
  return parsed !== null && parsed.mtime === undefined;
}

/**
 * Name and size, lowercased name: the identity that survives a copy or a move.
 * The modification time does not, so it cannot be part of this key.
 */
export function nameSizeKey(name: string, size: number): string {
  return `${name.toLowerCase()}::${size}`;
}

/**
 * Whether the file behind the signature really changed its bytes, judged only
 * by what survives a copy: name and size.
 *
 * The modification time changes when a file is copied, moved or restored from a
 * backup even though its bytes are identical, so on its own it proves nothing.
 * Treating every new mtime as an edit made a copied folder reread the metadata
 * of the whole library (and drop the playing track) for no reason.
 */
export function fileContentChanged(stored: string | undefined, incoming: string): boolean {
  if (!stored) return false;
  const a = parseFileSignature(stored);
  const b = parseFileSignature(incoming);
  // An unreadable baseline cannot prove a change either: the signature is
  // rewritten and the track keeps its metadata.
  if (!a || !b) return false;
  return a.name !== b.name || a.size !== b.size;
}

/**
 * Whether a stored signature and a freshly computed one describe the same file.
 * A legacy stored signature matches any file with the same name and size: the
 * mtime was never recorded, so there is nothing to compare it against.
 */
export function fileSignaturesMatch(stored: string | undefined, incoming: string): boolean {
  if (!stored) return false;
  if (stored === incoming) return true;

  const a = parseFileSignature(stored);
  const b = parseFileSignature(incoming);
  if (!a || !b) return false;
  if (a.name !== b.name || a.size !== b.size) return false;
  if (a.mtime === undefined || b.mtime === undefined) return true;
  return a.mtime === b.mtime;
}
