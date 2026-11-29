import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Folder access on Android through the Storage Access Framework.
 *
 * The WebView has no working directory picker there, so the native plugin asks
 * the system for a folder (ACTION_OPEN_DOCUMENT_TREE), keeps the permission and
 * lists the audio inside it page by page. Everything else in the library keeps
 * working on plain `File` objects: this module only turns SAF documents into
 * them, and only when their bytes are actually needed.
 */

export interface SafFolderEntry {
  documentId: string;
  name: string;
  /** Path inside the picked folder, subfolders included. */
  relativePath: string;
  size: number;
  lastModified: number;
  mimeType: string;
}

/** What the picker answers: the grant, not the contents. */
export interface SafFolderSummary {
  uri: string;
  name: string;
}

/**
 * One slice of the listing. `total` counts what the walk found so far and
 * `done` says the tree is exhausted: the plugin hands out the first page while
 * it is still walking, instead of holding everything back until the last folder.
 */
export interface SafFolderPage {
  uri: string;
  total: number;
  offset: number;
  entries: SafFolderEntry[];
  done?: boolean;
}

/** A document reference, which is all a track needs to be read later. */
export interface SafDocumentRef {
  documentId: string;
  name: string;
  mimeType?: string;
}

interface SafFolderPlugin {
  pickFolder(): Promise<SafFolderSummary>;
  listFolder(options: { uri: string; offset?: number; limit?: number }): Promise<SafFolderPage>;
  readFile(options: {
    uri: string;
    documentId: string;
    name: string;
  }): Promise<{ path: string; size: number }>;
  readFileBase64(options: {
    uri: string;
    documentId: string;
  }): Promise<{ data: string }>;
  releaseFolder(options: { uri: string }): Promise<void>;
  pruneCache(options: { maxBytes?: number }): Promise<SafCachePrune>;
}

/** What a prune did: files dropped, bytes freed, what is left. */
export interface SafCachePrune {
  removed: number;
  freed: number;
  bytes: number;
  kept: number;
}

const SafFolder = registerPlugin<SafFolderPlugin>('SafFolder');

/** Files per listing call: small enough to keep the bridge payload trivial. */
export const SAF_SCAN_PAGE_SIZE = 300;

/** True only where the system can really hand over a folder. */
/** Ceiling for the copies of SAF documents kept in the app cache. */
export const SAF_CACHE_MAX_BYTES = 200 * 1024 * 1024;

export function safFolderAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('SafFolder');
}

function isCancellation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /cancel/i.test(message);
}

/** Null when the user backs out of the folder picker. */
export async function pickSafFolder(): Promise<SafFolderSummary | null> {
  try {
    return await SafFolder.pickFolder();
  } catch (error) {
    if (isCancellation(error)) return null;
    throw error;
  }
}

export function listSafFolderPage(
  uri: string,
  offset = 0,
  limit = SAF_SCAN_PAGE_SIZE
): Promise<SafFolderPage> {
  return SafFolder.listFolder({ uri, offset, limit });
}

export interface SafWalkResult {
  /** Files the provider reported for the whole tree. */
  total: number;
  /** Files handed to `onPage` (all of them when the walk finished). */
  loaded: number;
  /** False when a page failed: the tree was not fully seen. */
  complete: boolean;
}

export interface SafWalkPageInfo {
  total: number;
  offset: number;
  loaded: number;
}

/**
 * Walks a granted tree page by page.
 *
 * A partial walk is never an error: the caller gets `complete: false` and must
 * treat the listing as unknown, which is what keeps a revoked permission or an
 * unplugged card from wiping the library.
 */
export async function walkSafFolder(
  uri: string,
  options: {
    limit?: number;
    onPage: (entries: SafFolderEntry[], info: SafWalkPageInfo) => Promise<void> | void;
  }
): Promise<SafWalkResult> {
  const limit = options.limit ?? SAF_SCAN_PAGE_SIZE;
  let offset = 0;
  let total = 0;

  for (;;) {
    let page: SafFolderPage;
    try {
      page = await listSafFolderPage(uri, offset, limit);
    } catch {
      return { total, loaded: offset, complete: false };
    }

    total = page.total;
    for (const entry of page.entries) {
      // One entry at a time: a failure while registering is not a listing
      // failure, and the page loop must keep going.
      await options.onPage([entry], { total, offset, loaded: offset });
      offset += 1;
    }

    if (page.entries.length === 0 || page.done === true) {
      return { total, loaded: offset, complete: true };
    }
    // Providers that report a real total (and the tests) can end the walk
    // without the flag.
    if (page.done === undefined && offset >= total) {
      return { total, loaded: offset, complete: true };
    }
  }
}

/**
 * Whether a finished walk may remove tracks it did not see.
 *
 * Two guards, both learned the hard way: a walk that did not complete saw only
 * part of the tree, and an empty answer for a folder that used to have music is
 * an unmounted card or a provider hiccup, not a deletion.
 */
export function shouldPruneMissingTracks(state: {
  complete: boolean;
  listedFiles: number;
  knownTracks: number;
}): boolean {
  if (!state.complete) return false;
  if (state.listedFiles === 0 && state.knownTracks > 0) return false;
  return true;
}

/**
 * Gives a folder permission back. Called when the library forgets the folder:
 * the system would otherwise keep the app allowed to read it forever.
 */
export async function releaseSafFolder(uri: string): Promise<void> {
  if (!safFolderAvailable()) return;
  try {
    await SafFolder.releaseFolder({ uri });
  } catch {
    // Releasing is best effort; a failure must not block removing the record.
  }
}

/**
 * Trims the copies readFile left in the app cache down to `maxBytes`, oldest
 * first. Without it every tag pass and every playback added a file that nobody
 * removed, so the cache ended up mirroring the library. Null when the platform
 * has no plugin or the prune failed: it is housekeeping, never a scan error.
 */
export async function pruneSafFileCache(
  maxBytes = SAF_CACHE_MAX_BYTES
): Promise<SafCachePrune | null> {
  if (!safFolderAvailable()) return null;
  try {
    return await SafFolder.pruneCache({ maxBytes });
  } catch {
    return null;
  }
}

const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'flac',
  'm4a',
  'm4b',
  'aac',
  'ogg',
  'oga',
  'opus',
  'wav',
  'aiff',
  'aif',
  'wma',
  'mp4',
  'ape',
]);

/**
 * The identity a file will get once it is a `File`: same three-part signature
 * the library already uses, so a rescan can skip what it imported before
 * without reading it again.
 */
export function safEntrySignature(entry: Pick<SafFolderEntry, 'name' | 'size' | 'lastModified'>): string {
  return `${entry.name}::${entry.size}::${entry.lastModified}`;
}

export function isSafLibraryEntry(entry: Pick<SafFolderEntry, 'name' | 'mimeType'>): boolean {
  const name = entry.name.toLowerCase();
  if (name.endsWith('.lrc')) return true;
  if (entry.mimeType.startsWith('audio/')) return true;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return AUDIO_EXTENSIONS.has(name.slice(dot + 1));
}

export function isSafLyricsEntry(entry: Pick<SafFolderEntry, 'name'>): boolean {
  return entry.name.toLowerCase().endsWith('.lrc');
}

export interface PendingSafFiles {
  /** Audio and lyric sidecars worth reading. */
  entries: SafFolderEntry[];
  /** Entries already imported, judged by signature alone. */
  skipped: number;
}

/**
 * Decides what a scan still has to read. Reading a folder costs a copy of every
 * byte through the provider, so anything whose signature the library already
 * knows is left alone.
 */
export function planSafScan(
  files: SafFolderEntry[],
  knownSignatures: ReadonlySet<string>
): PendingSafFiles {
  const seen = new Set<string>();
  const entries: SafFolderEntry[] = [];
  let skipped = 0;
  for (const entry of files) {
    if (!isSafLibraryEntry(entry)) continue;
    const signature = safEntrySignature(entry);
    if (knownSignatures.has(signature) || seen.has(signature)) {
      skipped += 1;
      continue;
    }
    seen.add(signature);
    entries.push(entry);
  }
  return { entries, skipped };
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer as ArrayBuffer;
}

/**
 * A real `File` for one SAF document. The plugin copies it into the app cache
 * and the local server serves those paths; if that is refused, the bytes travel
 * inline instead. Used for tags during a scan and for playback on demand, never
 * to duplicate the library.
 */
export async function readSafFile(uri: string, ref: SafDocumentRef & { lastModified?: number }): Promise<File> {
  const type = ref.mimeType || 'application/octet-stream';
  const lastModified = ref.lastModified ?? Date.now();
  try {
    const { path } = await SafFolder.readFile({ uri, documentId: ref.documentId, name: ref.name });
    const response = await fetch(Capacitor.convertFileSrc(path));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return new File([blob], ref.name, { type, lastModified });
  } catch {
    const { data } = await SafFolder.readFileBase64({ uri, documentId: ref.documentId });
    return new File([base64ToBuffer(data)], ref.name, { type, lastModified });
  }
}
