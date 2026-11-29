import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Folder access on Android through the Storage Access Framework.
 *
 * The WebView has no working directory picker there, so the native plugin asks
 * the system for a folder (ACTION_OPEN_DOCUMENT_TREE), keeps the permission and
 * returns the audio inside it. Everything else in the library keeps working on
 * plain `File` objects: this module only turns SAF documents into them.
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

export interface SafFolderListing {
  uri: string;
  name: string;
  files: SafFolderEntry[];
}

interface SafFolderPlugin {
  pickFolder(): Promise<SafFolderListing>;
  listFolder(options: { uri: string }): Promise<SafFolderListing>;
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
}

const SafFolder = registerPlugin<SafFolderPlugin>('SafFolder');

/** True only where the system can really hand over a folder. */
export function safFolderAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('SafFolder');
}

function isCancellation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /cancel/i.test(message);
}

/** Null when the user backs out of the folder picker. */
export async function pickSafFolder(): Promise<SafFolderListing | null> {
  try {
    return await SafFolder.pickFolder();
  } catch (error) {
    if (isCancellation(error)) return null;
    throw error;
  }
}

export function listSafFolder(uri: string): Promise<SafFolderListing> {
  return SafFolder.listFolder({ uri });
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
 * without downloading it again.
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
 * inline instead.
 */
export async function readSafFile(uri: string, entry: SafFolderEntry): Promise<File> {
  const type = entry.mimeType || 'application/octet-stream';
  try {
    const { path } = await SafFolder.readFile({
      uri,
      documentId: entry.documentId,
      name: entry.name,
    });
    const response = await fetch(Capacitor.convertFileSrc(path));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return new File([blob], entry.name, { type, lastModified: entry.lastModified });
  } catch {
    const { data } = await SafFolder.readFileBase64({ uri, documentId: entry.documentId });
    return new File([base64ToBuffer(data)], entry.name, { type, lastModified: entry.lastModified });
  }
}
