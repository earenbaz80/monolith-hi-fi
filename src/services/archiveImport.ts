/**
 * Internet Archive import, pure layer.
 *
 * F1 of the downloads study: archive.org is the only remote source, and the
 * user gives us an item link, not a file. Resolving that link, naming the files
 * we are about to create and refusing a download that turned out to be an HTML
 * error page are all decided here, without network or DOM, so the rules can be
 * tested on their own. The fetching lives in the library hook, which hands the
 * bytes to the same `handleFilesSelected` a manual import uses.
 *
 * Only two shapes are accepted: the item page (`/details/<id>`) and a direct
 * file link (`/download/<id>/<path>`). Anything else is rejected instead of
 * guessed, because an unfamiliar host is exactly how a "paste a link" field
 * turns into an open proxy.
 */

export const ARCHIVE_METADATA_ENDPOINT = 'https://archive.org/metadata';
export const ARCHIVE_DOWNLOAD_ENDPOINT = 'https://archive.org/download';

/** Hosts served by the Internet Archive itself; subdomains only appear after a redirect. */
const ARCHIVE_HOSTS = new Set(['archive.org', 'www.archive.org']);

/** Archive identifiers: letters, digits, dots, underscores and dashes. */
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'wav',
  'flac',
  'ogg',
  'oga',
  'opus',
  'm4a',
  'aac',
  'alac',
  'aiff',
  'aif',
  'wma',
  'ape',
  'wv',
]);

const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]+/g;

/**
 * `empty`: nothing was typed. `unsupported`: not a URL or not archive.org.
 * `item`: an archive.org URL that does not point at an item or a file in one.
 */
export type ArchiveUrlError = 'empty' | 'unsupported' | 'item';

export interface ArchiveTarget {
  identifier: string;
  /** Path inside the item, when the link points at a single file. */
  filePath?: string;
}

export type ArchiveUrlResult =
  | { ok: true; target: ArchiveTarget }
  | { ok: false; error: ArchiveUrlError };

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // A literal `%` that is not an escape: keep the segment as typed.
    return segment;
  }
}

/**
 * Parses an item link. A missing scheme is assumed to be https, because that is
 * what a user pasting `archive.org/details/...` means.
 */
export function parseArchiveUrl(raw: string): ArchiveUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'empty' };

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: 'unsupported' };
  }

  if (!ARCHIVE_HOSTS.has(url.hostname.toLowerCase())) {
    return { ok: false, error: 'unsupported' };
  }

  const segments = url.pathname
    .split('/')
    .filter(Boolean)
    .map(safeDecode);
  const [kind, identifier, ...rest] = segments;

  if (kind !== 'details' && kind !== 'download') return { ok: false, error: 'item' };
  if (!identifier || !IDENTIFIER_PATTERN.test(identifier)) {
    return { ok: false, error: 'item' };
  }

  return {
    ok: true,
    target: rest.length > 0 ? { identifier, filePath: rest.join('/') } : { identifier },
  };
}

export function archiveMetadataUrl(identifier: string): string {
  return `${ARCHIVE_METADATA_ENDPOINT}/${encodeURIComponent(identifier)}`;
}

/** Encodes every path segment, so a file name with spaces reaches the server intact. */
export function buildArchiveDownloadUrl(identifier: string, fileName: string): string {
  const path = fileName
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${ARCHIVE_DOWNLOAD_ENDPOINT}/${encodeURIComponent(identifier)}/${path}`;
}

/**
 * Turns an item name into one this app can keep: the file API forbids slashes
 * and the platform forbids a handful of characters, and a name that is only
 * dots would describe a directory instead of a file.
 */
export function sanitizeArchiveFileName(raw: string): string {
  return raw
    .replace(CONTROL_CHARS, ' ')
    .replace(ILLEGAL_NAME_CHARS, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');
}

/**
 * `File` name for a downloaded entry: the last path segment, decoded and
 * sanitised, falling back to the item identifier when the path has no usable
 * name of its own.
 */
export function archiveFileName(filePath: string | undefined, fallback: string): string {
  for (const candidate of [filePath, fallback]) {
    if (!candidate) continue;
    const lastSegment = candidate.split('/').filter(Boolean).at(-1) ?? '';
    const cleaned = sanitizeArchiveFileName(safeDecode(lastSegment));
    if (cleaned) return cleaned;
  }
  return 'archive-audio';
}

export function hasAudioExtension(fileName: string): boolean {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? AUDIO_EXTENSIONS.has(match[1].toLowerCase()) : false;
}

/** `audio/flac; charset=binary` -> `audio/flac`. */
export function normalizeContentType(value: string | null | undefined): string {
  if (!value) return '';
  return value.split(';')[0].trim().toLowerCase();
}

export function isAudioContentType(value: string | null | undefined): boolean {
  const type = normalizeContentType(value);
  return type.startsWith('audio/') || type === 'application/ogg';
}

/**
 * Whether a download is audio we can import. A declared audio type is enough;
 * a generic binary stream (or no header at all, which some proxies strip) is
 * accepted only when the name itself says it is audio. An HTML error page that
 * carries an `.mp3` name still fails, because its type is neither.
 */
export function acceptsDownloadedAudio(
  contentType: string | null | undefined,
  fileName: string
): boolean {
  if (isAudioContentType(contentType)) return true;
  const type = normalizeContentType(contentType);
  const genericStream = type === '' || type === 'application/octet-stream';
  return genericStream && hasAudioExtension(fileName);
}

export interface ArchiveDownloadFile {
  /** Path inside the item, as the metadata lists it. */
  name: string;
  /** Bytes, when the item reports them; `null` otherwise. */
  size: number | null;
}

interface RawMetadataFile {
  name: string;
  size: unknown;
}

function readMetadataFiles(metadata: unknown): RawMetadataFile[] {
  if (!metadata || typeof metadata !== 'object') return [];
  const files = (metadata as { files?: unknown }).files;
  if (!Array.isArray(files)) return [];

  const out: RawMetadataFile[] = [];
  for (const entry of files) {
    if (!entry || typeof entry !== 'object') continue;
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== 'string' || !name) continue;
    out.push({ name, size: (entry as { size?: unknown }).size });
  }
  return out;
}

function readByteSize(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw);
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

/**
 * Audio entries of an item, in the order the item lists them (albums rely on
 * it). `filePath` narrows the result to the single file a download link named;
 * a link to a non-audio file yields nothing instead of downloading it.
 */
export function selectArchiveAudioFiles(
  metadata: unknown,
  filePath?: string
): ArchiveDownloadFile[] {
  const audio = readMetadataFiles(metadata).filter((file) => hasAudioExtension(file.name));
  const wanted = filePath ? audio.filter((file) => file.name === filePath) : audio;

  const seen = new Set<string>();
  const result: ArchiveDownloadFile[] = [];
  for (const file of wanted) {
    if (seen.has(file.name)) continue;
    seen.add(file.name);
    result.push({ name: file.name, size: readByteSize(file.size) });
  }
  return result;
}
