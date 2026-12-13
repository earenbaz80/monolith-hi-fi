import { Track } from '../types/audio';
import { keepPendingGenre, keepPendingGenreRow } from '../utils/legacyGenre';

const DB_NAME = 'monolith-hifi-library';
const DB_VERSION = 3;
const STORE_NAME = 'localTracks';
const FOLDERS_STORE_NAME = 'libraryFolders';
/** Cover bytes, one entry per distinct picture instead of one per track. */
const COVERS_STORE_NAME = 'coverArt';

/** Rows stamped in one transaction when a scan finishes its walk. */
const SEEN_WRITE_CHUNK = 400;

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
  /** Legacy: covers used to be copied into every record. */
  coverBlob?: Blob;
  /** Content key of this track's picture in the cover store. */
  coverKey?: string;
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
        if (!db.objectStoreNames.contains(COVERS_STORE_NAME)) {
          db.createObjectStore(COVERS_STORE_NAME, { keyPath: 'key' });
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
      // A whole-row write can land on a row that still waits for its genre
      // (a restored backup, a re-imported file). The stored row is read first
      // so the marker survives the replacement.
      const getReq = store.get(record.id);
      getReq.onsuccess = () => {
        const existing = getReq.result as PersistedLocalTrackRecord | undefined;
        store.put(keepPendingGenreRow(existing, record));
      };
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

/**
 * Writes many rows in one transaction. A scan registers thousands of files and
 * a transaction per file is what made the first pass crawl.
 */
export async function saveLocalTracksBatch(
  records: PersistedLocalTrackRecord[]
): Promise<boolean> {
  if (records.length === 0) return true;
  const db = await openLibraryDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const record of records) {
        const getReq = store.get(record.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as PersistedLocalTrackRecord | undefined;
          store.put(keepPendingGenreRow(existing, record));
        };
      }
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

/** Rows per read: one page never blocks the first screen for a whole library. */
export const LIBRARY_PAGE_SIZE = 2000;

/** The stored record as a track, filled in place and never copied. */
function hydrateRecord(record: PersistedLocalTrackRecord): Track | null {
  if (!record || !record.track) return null;
  const track = record.track as Track;
  track.sourceType = 'file';
  track.objectUrl = record.audioBlob ? URL.createObjectURL(record.audioBlob) : undefined;
  // Stored art is not turned into a URL here: thousands of them at once is the
  // memory bill that used to kill the renderer. The rows on screen ask later.
  track.coverUrl = record.coverRemoteUrl;
  track.localCoverKey = record.coverKey;
  return track;
}

/**
 * One page of the library, in stored key order.
 *
 * `afterKey` is the last id of the page before it, so each read builds only its
 * own rows. The whole-store read this replaces held the first screen for as
 * long as every row took to arrive.
 */
export async function loadLocalTracksPage(
  afterKey: string | null,
  limit = LIBRARY_PAGE_SIZE
): Promise<{ tracks: Track[]; lastKey: string | null }> {
  const db = await openLibraryDb();
  if (!db) return { tracks: [], lastKey: null };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const range = afterKey ? IDBKeyRange.lowerBound(afterKey, true) : undefined;
      const req = store.getAll(range, limit);

      req.onsuccess = () => {
        const records = Array.isArray(req.result)
          ? (req.result as PersistedLocalTrackRecord[])
          : [];
        const tracks: Track[] = [];
        for (const record of records) {
          const track = hydrateRecord(record);
          if (track) tracks.push(track);
        }
        db.close();
        resolve({
          tracks,
          lastKey: records.length > 0 ? records[records.length - 1].id : null,
        });
      };

      req.onerror = () => {
        db.close();
        resolve({ tracks: [], lastKey: null });
      };
    } catch {
      db.close();
      resolve({ tracks: [], lastKey: null });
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

        // The rows arrive in the key order they were stored in, and each one is
        // filled in place. Sorting and copying fourteen thousand objects here
        // was the pass that blocked the first screen; the list sorts itself
        // when it draws.
        const hydrated: Track[] = [];
        for (const rec of records) {
          if (!rec || !rec.track) continue;
          const track = rec.track as Track;
          track.sourceType = 'file';
          track.objectUrl = rec.audioBlob ? URL.createObjectURL(rec.audioBlob) : undefined;
          // Stored art is not turned into a URL here: thousands of them at once
          // is the memory bill that used to kill the renderer. The rows that
          // are actually on screen ask for theirs.
          track.coverUrl = rec.coverRemoteUrl;
          track.localCoverKey = rec.coverKey;
          hydrated.push(track);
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

export type LocalTrackPatch = Partial<Omit<Track, 'id' | 'objectUrl' | 'coverUrl'>> & {
  /** `null` clears the address: the row goes back to a picture with no source. */
  coverRemoteUrl?: string | null;
  /** `null` clears the pointer: the stored bytes stay, this row just leaves them. */
  coverKey?: string | null;
  /** The patch came from a real tag read: it may settle a pending genre. */
  genreRead?: boolean;
};

/** The record a patch produces, or null when the track is gone. */
function applyTrackPatch(
  existing: PersistedLocalTrackRecord | undefined,
  patch: LocalTrackPatch
): PersistedLocalTrackRecord | null {
  if (!existing) return null;
  const { coverRemoteUrl, coverKey, genreRead, ...fieldPatch } = patch;
  // A row waiting for its genre keeps the marker when this write read no tags.
  const trackFields = keepPendingGenre(existing.track, fieldPatch, Boolean(genreRead));
  return {
    ...existing,
    coverRemoteUrl:
      coverRemoteUrl === undefined ? existing.coverRemoteUrl : (coverRemoteUrl ?? undefined),
    coverKey: coverKey === undefined ? existing.coverKey : (coverKey ?? undefined),
    track: {
      ...existing.track,
      ...trackFields,
    },
  };
}

export async function updateLocalTrackMetadata(id: string, patch: LocalTrackPatch): Promise<void> {
  await runTrackTransaction('readwrite', (store) => {
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const updated = applyTrackPatch(
        getReq.result as PersistedLocalTrackRecord | undefined,
        patch
      );
      if (updated) store.put(updated);
    };
  });
}

/**
 * Applies many patches in one transaction. A tag pass touches thousands of
 * rows; one read-modify-write round trip per row is what kept it slow.
 */
export async function updateLocalTrackMetadataBatch(
  updates: readonly { id: string; patch: LocalTrackPatch }[]
): Promise<boolean> {
  if (updates.length === 0) return true;
  return runTrackTransaction('readwrite', (store) => {
    for (const { id, patch } of updates) {
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const updated = applyTrackPatch(
          getReq.result as PersistedLocalTrackRecord | undefined,
          patch
        );
        if (updated) store.put(updated);
      };
    }
  });
}

/**
 * Stamps the tracks a scan pass saw, in one transaction: hundreds of files
 * would otherwise mean hundreds of read-modify-write round trips.
 */
export async function markLocalTracksSeen(
  entries: readonly { id: string; signature: string }[],
  seenAt: number
): Promise<void> {
  if (entries.length === 0) return;
  const db = await openLibraryDb();
  if (!db) return;

  // One transaction for the whole tree would stay open for seconds, and every
  // cover write the list asks for would wait behind it. Small chunks leave
  // room between them for those writes to land.
  for (let index = 0; index < entries.length; index += SEEN_WRITE_CHUNK) {
    const chunk = entries.slice(index, index + SEEN_WRITE_CHUNK);
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const entry of chunk) {
          const getReq = store.get(entry.id);
          getReq.onsuccess = () => {
            const record = getReq.result as PersistedLocalTrackRecord | undefined;
            if (!record) return;
            store.put({
              ...record,
              track: { ...record.track, lastSeenAt: seenAt, fileSignature: entry.signature },
            });
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  db.close();
}

/**
 * Removes the tracks of a folder that a completed scan did not see.
 *
 * Deletion by timestamp instead of set comparison: the pass stamps what it
 * finds, so anything older than the pass start is gone from the tree. The
 * caller decides whether a pass may prune at all (`shouldPruneMissingTracks`).
 */
export async function deleteUnseenLocalTracks(
  folderId: string,
  seenBefore: number
): Promise<string[]> {
  const db = await openLibraryDb();
  if (!db) return [];

  const removed = await new Promise<string[]>((resolve) => {
    const ids: string[] = [];
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result as IDBCursorWithValue | null;
        if (!cursor) return;
        const record = cursor.value as PersistedLocalTrackRecord;
        const track = record?.track;
        if (
          track &&
          track.sourceFolderId === folderId &&
          (track.lastSeenAt ?? 0) < seenBefore
        ) {
          ids.push(record.id);
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(ids);
      tx.onerror = () => resolve(ids);
      tx.onabort = () => resolve(ids);
    } catch {
      resolve(ids);
    }
  });
  db.close();
  return removed;
}

/** Whether the track already carries cover bytes in the library. */
export async function hasLocalTrackCover(id: string): Promise<boolean> {
  let found = false;
  await runTrackTransaction('readonly', (store) => {
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const record = getReq.result as PersistedLocalTrackRecord | undefined;
      found = Boolean(record?.coverBlob || record?.coverKey);
    };
  });
  return found;
}

/**
 * Content key of a picture: the same image on every track of an album is one
 * entry, so a 14k-track library does not store its art fourteen thousand times.
 */
export async function coverKeyFor(blob: Blob): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    // No SubtleCrypto (or an unreadable blob): size and type still group the
    // copies of one album together, which is what the key is for.
    return `len-${blob.size}-${blob.type || 'image'}`;
  }
}

/**
 * Stores the bytes of a cover, the same way the audio blob is stored, so the
 * library does not depend on the network or on the file still being there.
 * The picture is written once per content key; records only point at it.
 */
export async function saveLocalTrackCover(id: string, blob: Blob): Promise<boolean> {
  if (blob.size === 0) return false;
  const key = await coverKeyFor(blob);
  const db = await openLibraryDb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction([STORE_NAME, COVERS_STORE_NAME], 'readwrite');
      const tracks = tx.objectStore(STORE_NAME);
      const covers = tx.objectStore(COVERS_STORE_NAME);
      const getReq = tracks.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as PersistedLocalTrackRecord | undefined;
        if (!existing) return;
        if (existing.coverKey === key && !existing.coverBlob) return;
        covers.put({ key, blob });
        tracks.put({ ...existing, coverKey: key, coverBlob: undefined });
      };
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

/** One picture of the cover store by its content key, for undo. */
export async function loadCoverBlobByKey(key: string): Promise<Blob | null> {
  const db = await openLibraryDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(COVERS_STORE_NAME, 'readonly');
      const req = tx.objectStore(COVERS_STORE_NAME).get(key);
      req.onsuccess = () => {
        const art = req.result as { blob?: Blob } | undefined;
        db.close();
        resolve(art?.blob ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/** The stored picture of a track, or null when it has none yet. */
export async function loadLocalTrackCover(id: string): Promise<Blob | null> {
  const db = await openLibraryDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    let settled = false;
    const answer = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      resolve(blob);
    };
    try {
      const tx = db.transaction([STORE_NAME, COVERS_STORE_NAME], 'readonly');
      const getReq = tx.objectStore(STORE_NAME).get(id);
      getReq.onsuccess = () => {
        const record = getReq.result as PersistedLocalTrackRecord | undefined;
        if (record?.coverBlob) {
          answer(record.coverBlob);
          return;
        }
        if (!record?.coverKey) {
          answer(null);
          return;
        }
        const artReq = tx.objectStore(COVERS_STORE_NAME).get(record.coverKey);
        artReq.onsuccess = () => {
          const art = artReq.result as { blob?: Blob } | undefined;
          answer(art?.blob ?? null);
        };
        artReq.onerror = () => answer(null);
      };
      getReq.onerror = () => answer(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
      tx.onabort = () => db.close();
    } catch {
      db.close();
      answer(null);
    }
  });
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

