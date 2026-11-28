/**
 * The manual queue order, kept so a reload does not lose it.
 *
 * The order is a list of track ids and never of track objects: the library
 * keeps hydrating and refreshing metadata behind it, and a stored snapshot of
 * the old objects would bring back titles and covers that no longer exist.
 *
 * Every container (the library, or one playlist) owns its own entry. Reading is
 * a projection over the current library, not a rewrite of what was saved: ids
 * the library no longer has are dropped, tracks the container gained since the
 * order was written are appended in container order, and the stored list stays
 * untouched. That way a library still hydrating after a reload, a denied folder
 * or a deleted track can never erase an order permanently.
 */
export const QUEUE_ORDER_STORAGE_KEY = 'monolith-queue-order-v1';

/** The library is a container too; playlists are keyed by their own id. */
export const LIBRARY_CONTAINER_ID = 'all';

/** One container's order: the id it was built for plus the track ids in order. */
export interface StoredQueueOrder {
  containerId: string;
  trackIds: string[];
}

/** Everything on disk: container id → ordered track ids. */
export type QueueOrderStore = Record<string, string[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the stored map, forgiving a payload written by an older build or by
 * hand: anything that is not an object of non-empty id lists is ignored instead
 * of throwing, and the same id twice in one container counts once.
 */
export function parseQueueOrderStore(raw: string | null): QueueOrderStore {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) return {};

  const store: QueueOrderStore = {};
  for (const [containerId, value] of Object.entries(parsed)) {
    if (!Array.isArray(value)) continue;
    const seen = new Set<string>();
    const trackIds: string[] = [];
    for (const entry of value) {
      if (typeof entry !== 'string' || entry.length === 0) continue;
      if (seen.has(entry)) continue;
      seen.add(entry);
      trackIds.push(entry);
    }
    if (trackIds.length > 0) store[containerId] = trackIds;
  }
  return store;
}

/** Writes the map back without empty containers, which mean "no order here". */
export function serializeQueueOrderStore(store: QueueOrderStore): string {
  const payload: QueueOrderStore = {};
  for (const [containerId, trackIds] of Object.entries(store)) {
    if (trackIds.length === 0) continue;
    payload[containerId] = [...trackIds];
  }
  return JSON.stringify(payload);
}

/** Order saved for `containerId`, or null when that container never had one. */
export function readQueueOrder(
  store: QueueOrderStore,
  containerId: string
): StoredQueueOrder | null {
  const trackIds = store[containerId];
  if (!trackIds || trackIds.length === 0) return null;
  return { containerId, trackIds: [...trackIds] };
}

/**
 * Returns a copy of the map with one container replaced. Other containers are
 * left exactly as they were, and an empty list removes the entry instead of
 * leaving a `[]` that would read as an order.
 */
export function writeQueueOrder(
  store: QueueOrderStore,
  containerId: string,
  trackIds: readonly string[]
): QueueOrderStore {
  const next: QueueOrderStore = {};
  for (const [key, value] of Object.entries(store)) {
    if (key === containerId) continue;
    next[key] = [...value];
  }
  if (trackIds.length > 0) next[containerId] = [...trackIds];
  return next;
}

export interface ReconcileQueueOrderInput {
  /** Order the listener built, as track ids. */
  orderedIds: readonly string[];
  /** Ids the container holds right now, in the container's own order. */
  containerIds: readonly string[];
  /** Ids that still exist (the library); defaults to the container's. */
  knownIds?: readonly string[];
}

/**
 * Applies a saved order to the queue as it is now.
 *
 * Saved ids that still exist keep their manual position, the container's new
 * tracks go to the end in container order, and anything unknown or repeated is
 * dropped. An order that shares nothing with the container (a different
 * library) therefore degrades to the container's own order instead of an empty
 * queue, and a queue edited inside a playlist may still hold a track that
 * "play next" pulled in from elsewhere in the library.
 */
export function reconcileQueueOrder({
  orderedIds,
  containerIds,
  knownIds = containerIds,
}: ReconcileQueueOrderInput): string[] {
  const known = new Set(knownIds);
  const placed = new Set<string>();
  const next: string[] = [];

  for (const id of orderedIds) {
    if (!known.has(id) || placed.has(id)) continue;
    placed.add(id);
    next.push(id);
  }
  for (const id of containerIds) {
    if (placed.has(id)) continue;
    placed.add(id);
    next.push(id);
  }
  return next;
}
