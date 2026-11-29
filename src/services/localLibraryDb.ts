import { Track } from '../types/audio';

const DB_NAME = 'monolith-hifi-library';
const DB_VERSION = 2;
const STORE_NAME = 'localTracks';
const FOLDERS_STORE_NAME = 'libraryFolders';

export type LibraryFolderKind = 'handle' | 'directory' | 'path';

export interface LibraryFolderRecord {
  id: string;
  name: string;
  pathLabel: string;
  kind: LibraryFolderKind;
  addedAt: number;
  lastScannedAt: number | null;
  trackCount: number;
  handle?: FileSystemDirectoryHandle;
  /**
   * Android only: the tree URI granted through the Storage Access Framework.
   * It is what makes a folder survive a restart, since the WebView has no
   * directory handle to keep there.
   */
  nativeTreeUri?: string;
}

export interface PersistedLocalTrackRecord {
  id: string;
  addedAt: number;
  /**
   * Absent for tracks imported from a linked folder: their file is read back
   * from the directory handle instead of being duplicated into the database.
   */
  audioBlob?: Blob;
  coverBlob?: Blob;
  coverRemoteUrl?: string;
  track: Omit<Track, 'objectUrl' | 'coverUrl'>;
}

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openLibraryDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('addedAt', 'addedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(FOLDERS_STORE_NAME)) {
          const folderStore = db.createObjectStore(FOLDERS_STORE_NAME, { keyPath: 'id' });
          folderStore.createIndex('addedAt', 'addedAt', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalTrack(record: PersistedLocalTrackRecord): Promise<boolean> {
  const db = await openLibraryDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadAllLocalTracks(): Promise<Track[]> {
  const db = await openLibraryDb();
  if (!db) return [];

  return new Promise<Track[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => {
        const records = Array.isArray(req.result)
          ? (req.result as PersistedLocalTrackRecord[])
          : [];
        records.sort((a, b) => a.addedAt - b.addedAt);

        const hydrated: Track[] = [];
        for (const rec of records) {
          if (!rec || !rec.track) continue;
          const objectUrl = rec.audioBlob ? URL.createObjectURL(rec.audioBlob) : undefined;
          const coverUrl = rec.coverBlob
            ? URL.createObjectURL(rec.coverBlob)
            : rec.coverRemoteUrl;
          hydrated.push({
            ...rec.track,
            sourceType: 'file',
            objectUrl,
            coverUrl,
          });
        }
        db.close();
        resolve(hydrated);
      };

      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

/**
 * Runs `work` inside one transaction on the library store and reports whether
 * it committed. Every read-modify-write of a track record goes through here so
 * the open/commit/close dance only lives once.
 */
async function runTrackTransaction(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => void
): Promise<boolean> {
  const db = await openLibraryDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, mode);
      work(tx.objectStore(STORE_NAME));
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function updateLocalTrackMetadata(
  id: string,
  patch: Partial<Omit<Track, 'id' | 'objectUrl' | 'coverUrl'>> & {
    coverRemoteUrl?: string;
  }
): Promise<void> {
  const { coverRemoteUrl, ...trackFields } = patch;
  await runTrackTransaction('readwrite', (store) => {
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as PersistedLocalTrackRecord | undefined;
      if (!existing) return;
      const updated: PersistedLocalTrackRecord = {
        ...existing,
        coverRemoteUrl: coverRemoteUrl ?? existing.coverRemoteUrl,
        track: {
          ...existing.track,
          ...trackFields,
        },
      };
      store.put(updated);
    };
  });
}

/** Whether the track already carries cover bytes in the library. */
export async function hasLocalTrackCover(id: string): Promise<boolean> {
  let found = false;
  await runTrackTransaction('readonly', (store) => {
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const record = getReq.result as PersistedLocalTrackRecord | undefined;
      found = Boolean(record?.coverBlob);
    };
  });
  return found;
}

/**
 * Stores the bytes of an online cover next to the track record, the same way
 * the audio blob is stored, so the library does not depend on the network.
 * Stored bytes win: asking twice for the same cover never rewrites the image.
 */
export async function saveLocalTrackCover(id: string, blob: Blob): Promise<boolean> {
  let stored = false;
  await runTrackTransaction('readwrite', (store) => {
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as PersistedLocalTrackRecord | undefined;
      if (!existing) return;
      if (!existing.coverBlob) store.put({ ...existing, coverBlob: blob });
      stored = true;
    };
  });
  return stored;
}

export async function deleteLocalTrack(id: string): Promise<void> {
  const db = await openLibraryDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function saveLibraryFolder(record: LibraryFolderRecord): Promise<void> {
  const db = await openLibraryDb();
  if (!db) return;

  const writeRecord = (rec: LibraryFolderRecord) =>
    new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(FOLDERS_STORE_NAME, 'readwrite');
        tx.objectStore(FOLDERS_STORE_NAME).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });

  const ok = await writeRecord(record);
  if (!ok && record.handle) {
    const { handle: _ignored, ...withoutHandle } = record;
    await writeRecord({
      ...withoutHandle,
      kind: record.kind === 'handle' ? 'directory' : record.kind,
    });
  }
  db.close();
}

export async function loadLibraryFolders(): Promise<LibraryFolderRecord[]> {
  const db = await openLibraryDb();
  if (!db) return [];

  return new Promise<LibraryFolderRecord[]>((resolve) => {
    try {
      const tx = db.transaction(FOLDERS_STORE_NAME, 'readonly');
      const req = tx.objectStore(FOLDERS_STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? (req.result as LibraryFolderRecord[]) : [];
        items.sort((a, b) => a.addedAt - b.addedAt);
        db.close();
        resolve(items);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function deleteLibraryFolder(id: string): Promise<void> {
  const db = await openLibraryDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(FOLDERS_STORE_NAME, 'readwrite');
      tx.objectStore(FOLDERS_STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

