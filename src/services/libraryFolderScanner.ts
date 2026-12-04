const AUDIO_EXT_REGEX = /\.(mp3|wav|flac|ogg|opus|m4a|aac|alac|aiff|wma)$/i;
const LRC_EXT_REGEX = /\.lrc$/i;

/**
 * Playlists are not audio, whatever the platform calls them.
 *
 * Android reports `.m3u` as `audio/x-mpegurl` and `.pls` as `audio/x-scpls`, so
 * a scan that trusted `audio/*` imported every playlist next to the music as a
 * track with a placeholder duration of three minutes.
 */
const PLAYLIST_EXT_REGEX = /\.(m3u8?|pls)$/i;

export function isPlaylistFile(name: string): boolean {
  return PLAYLIST_EXT_REGEX.test(name);
}

export function isAudioFile(file: File): boolean {
  if (isPlaylistFile(file.name)) return false;
  return file.type.startsWith('audio/') || AUDIO_EXT_REGEX.test(file.name);
}

export function isLrcFile(file: File): boolean {
  return LRC_EXT_REGEX.test(file.name);
}

/**
 * `name::size::lastModified`: size alone left an edited file with the same
 * signature forever. See `services/fileSignature.ts` for legacy parsing.
 */
export function computeFileSignature(file: File): string {
  const mtime = Number.isFinite(file.lastModified) ? Math.round(file.lastModified) : 0;
  return `${file.name}::${file.size}::${mtime}`;
}

/**
 * Normalizes a path to a comparable key: forward slashes, no empty or `.`
 * segments, lower case (Android/macOS file systems are case-insensitive).
 */
export function normalizeRelativePath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment && segment !== '.')
    .join('/')
    .toLowerCase();
}

export function extractRootFolderName(files: File[], fallback = 'Carpeta local'): string {
  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel && rel.includes('/')) {
      const root = rel.split('/')[0]?.trim();
      if (root) return root;
    }
  }
  return fallback;
}

/**
 * Whether `showDirectoryPicker` can really pick a folder on this platform.
 *
 * Android's WebView ships the API as a stub that rejects with `AbortError`, the
 * same error a cancellation produces, so the scanner reads it as "the user
 * cancelled" and the folder button does nothing at all. The caller falls back
 * to the file picker there instead.
 */
export function supportsDirectoryPicker(platform: string): boolean {
  return platform !== 'android';
}

export type PickDirectoryResult =
  | { status: 'selected'; handle: FileSystemDirectoryHandle }
  | { status: 'cancelled' }
  | { status: 'unsupported' };

interface WindowWithDirPicker extends Window {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
}

export async function pickDirectoryHandle(): Promise<PickDirectoryResult> {
  if (typeof window === 'undefined') return { status: 'unsupported' };
  const picker = (window as WindowWithDirPicker).showDirectoryPicker;
  if (typeof picker !== 'function') {
    return { status: 'unsupported' };
  }

  try {
    const handle = await picker({ mode: 'read' });
    return { status: 'selected', handle };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    // SecurityError (e.g. cross-origin iframe) or unsupported environment
    return { status: 'unsupported' };
  }
}

interface HandleWithPermissions extends FileSystemDirectoryHandle {
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export async function ensureDirectoryReadPermission(
  handle: FileSystemDirectoryHandle,
  requestIfPrompt: boolean
): Promise<boolean> {
  const extHandle = handle as HandleWithPermissions;
  try {
    if (typeof extHandle.queryPermission === 'function') {
      const current = await extHandle.queryPermission({ mode: 'read' });
      if (current === 'granted') return true;
      if (current === 'prompt' && requestIfPrompt && typeof extHandle.requestPermission === 'function') {
        const requested = await extHandle.requestPermission({ mode: 'read' });
        return requested === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Only reads the permission state: never triggers a browser prompt. */
export async function hasDirectoryReadPermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
  const extHandle = handle as HandleWithPermissions;
  if (typeof extHandle.queryPermission !== 'function') return true;
  try {
    return (await extHandle.queryPermission({ mode: 'read' })) === 'granted';
  } catch {
    return false;
  }
}

export interface ScannedFiles {
  files: File[];
  /** File → path relative to the scanned directory handle. */
  relativePaths: Map<File, string>;
}

async function walkDirectory(
  handle: FileSystemDirectoryHandle,
  includeSubfolders: boolean,
  onFile: (file: File, relativePath: string) => void
): Promise<void> {
  const walk = async (dirHandle: FileSystemDirectoryHandle, prefix: string, depth: number) => {
    const iterable = dirHandle as FileSystemDirectoryHandle & {
      values?: () => AsyncIterable<FileSystemHandle>;
    };
    if (typeof iterable.values !== 'function') return;

    for await (const entry of iterable.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'file') {
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          onFile(file, path);
        } catch {
          // skip unreadable files
        }
      } else if (entry.kind === 'directory' && includeSubfolders && depth < 10) {
        await walk(entry as FileSystemDirectoryHandle, path, depth + 1);
      }
    }
  };

  await walk(handle, '', 0);
}

export async function collectFilesFromDirectoryHandle(
  handle: FileSystemDirectoryHandle,
  includeSubfolders: boolean
): Promise<ScannedFiles> {
  const files: File[] = [];
  const relativePaths = new Map<File, string>();
  await walkDirectory(handle, includeSubfolders, (file, relativePath) => {
    if (!isAudioFile(file) && !isLrcFile(file)) return;
    files.push(file);
    relativePaths.set(file, relativePath);
  });
  return { files, relativePaths };
}

/**
 * Builds a normalized path → File index of a directory, used to reattach
 * persisted tracks to their files after a reload without duplicating the audio.
 */
export async function indexAudioFilesByPath(
  handle: FileSystemDirectoryHandle,
  includeSubfolders: boolean
): Promise<Map<string, File>> {
  const index = new Map<string, File>();
  await walkDirectory(handle, includeSubfolders, (file, relativePath) => {
    if (!isAudioFile(file)) return;
    index.set(normalizeRelativePath(relativePath), file);
  });
  return index;
}
