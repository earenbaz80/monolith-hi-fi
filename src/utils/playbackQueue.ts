import type { RepeatMode } from '../types/audio';

/** Anything the queue can walk: the whole library or the active container. */
export type QueueTrackLike = { id: string | number };

export interface FindPlayableTrackInput<T extends QueueTrackLike> {
  queue: T[];
  /** First index to try; the walk continues in `direction`. */
  startIndex: number;
  direction: -1 | 1;
  /** A track whose file is gone cannot be loaded, so it is skipped. */
  playable?: (track: T) => boolean;
  /** When false the walk stops at the edge of the queue instead of wrapping. */
  wrap?: boolean;
}

/**
 * First track that can actually be loaded, walking one step at a time.
 *
 * Skipping lives here so every path through the queue (next, prev, step, the
 * staged shuffle target) agrees on what "the next track" means when some of
 * them are missing. It visits each entry at most once, so a queue where nothing
 * is playable ends in `null` instead of looping.
 */
export function findPlayableTrack<T extends QueueTrackLike>({
  queue,
  startIndex,
  direction,
  playable,
  wrap = true,
}: FindPlayableTrackInput<T>): T | null {
  const size = queue.length;
  if (size === 0) return null;
  const isPlayable = playable ?? (() => true);

  let index = startIndex;
  for (let visited = 0; visited < size; visited += 1) {
    if (index < 0 || index >= size) {
      if (!wrap) return null;
      index = ((index % size) + size) % size;
    }
    const track = queue[index];
    if (track && isPlayable(track)) return track;
    index += direction;
  }
  return null;
}

/**
 * Reorders the queue by dragging one row onto another position. The queue is a
 * value here: every operation returns a new array, and an unusable index leaves
 * the order untouched instead of throwing.
 */
export function moveQueueItem<T>(queue: T[], from: number, to: number): T[] {
  if (from === to) return [...queue];
  if (from < 0 || from >= queue.length || to < 0 || to >= queue.length) return [...queue];

  const next = [...queue];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Removes one entry; the queue itself decides nothing about playback. */
export function removeQueueItemAt<T>(queue: T[], index: number): T[] {
  if (index < 0 || index >= queue.length) return [...queue];
  return [...queue.slice(0, index), ...queue.slice(index + 1)];
}

/**
 * "Play next": the track goes right after the one that is playing, and an
 * occurrence already in the queue moves there instead of being duplicated.
 * With no current track in the queue it goes first, which is what the caller
 * asked for either way.
 */
export function insertAfterCurrent<T extends QueueTrackLike>(
  queue: T[],
  track: T,
  currentId: T['id']
): T[] {
  const rest = queue.filter((item) => item.id !== track.id);
  const currentIndex = rest.findIndex((item) => item.id === currentId);
  const next = [...rest];
  next.splice(currentIndex === -1 ? 0 : currentIndex + 1, 0, track);
  return next;
}

/** "Add to queue": the track moves to the end, once. */
export function appendQueueItem<T extends QueueTrackLike>(queue: T[], track: T): T[] {
  return [...queue.filter((item) => item.id !== track.id), track];
}

/**
 * The same two edits over the queue's stored form (a list of ids). A manual
 * order is persisted as ids, so it is edited as ids too instead of wrapping
 * every entry in a track object just to unwrap it again.
 */
export function insertIdAfterCurrent(ids: string[], id: string, currentId: string): string[] {
  const rest = ids.filter((item) => item !== id);
  const currentIndex = rest.indexOf(currentId);
  const next = [...rest];
  next.splice(currentIndex === -1 ? 0 : currentIndex + 1, 0, id);
  return next;
}

/** "Add to queue" over an id list: the id moves to the end, once. */
export function appendQueueId(ids: string[], id: string): string[] {
  return [...ids.filter((item) => item !== id), id];
}

export interface ResolvePlayableInput<T extends QueueTrackLike> {
  queue: T[];
  /** Track the caller asked for: a row tap, a restore, a hand-off. */
  requestedId: T['id'];
  playable?: (track: T) => boolean;
}

/**
 * Track that should actually play for a request.
 *
 * A playable request is returned untouched, so tapping a normal row still plays
 * that row. A missing one is replaced by the next playable track in the queue
 * (wrapping around): handing the engine a file that is gone only produced
 * silence. `null` means nothing in the queue can play; an id that is not in the
 * queue is returned as it came.
 */
export function resolvePlayableTrackId<T extends QueueTrackLike>({
  queue,
  requestedId,
  playable,
}: ResolvePlayableInput<T>): T['id'] | null {
  const index = queue.findIndex((track) => track.id === requestedId);
  if (index === -1) return requestedId;

  const isPlayable = playable ?? (() => true);
  if (isPlayable(queue[index])) return requestedId;

  const next = findPlayableTrack({ queue, startIndex: index + 1, direction: 1, playable });
  return next ? next.id : null;
}

export interface NextTrackInput<T extends QueueTrackLike> {
  /** Queue the player is walking: the active container, or the whole library. */
  queue: T[];
  currentTrackId: T['id'];
  repeat: RepeatMode;
  shuffle: boolean;
  /**
   * Manual skip (deck button, keyboard, lock screen) versus an automatic
   * advance (track end, pre-end crossfade). The two differ only in how they
   * treat Repeat One.
   */
  manual: boolean;
  /**
   * Track already staged for the next advance: the shuffle pick, or the
   * stand-by deck the crossfade is about to bring in.
   */
  upcomingTrackId?: T['id'] | null;
  /** Injectable RNG so callers and tests can make shuffle deterministic. */
  random?: () => number;
  /** Tracks that cannot be loaded (missing files) are skipped, never staged. */
  playable?: (track: T) => boolean;
}

/**
 * Decides which track plays next, or `null` when playback has to stop.
 *
 * Three rules that have bitten this player before:
 *
 * - A manual skip always moves forward, even with Repeat One active; only an
 *   automatic advance may replay the current track.
 * - Under shuffle, an advance never lands on the track that is already playing.
 * - A track whose file disappeared is skipped: handing it to the engine only
 *   produced a silent stall.
 */
export function computeNextTrackId<T extends QueueTrackLike>({
  queue,
  currentTrackId,
  repeat,
  shuffle,
  manual,
  upcomingTrackId = null,
  random = Math.random,
  playable,
}: NextTrackInput<T>): T['id'] | null {
  if (queue.length === 0) return null;
  const isPlayable = playable ?? (() => true);

  if (!manual) {
    // The staged target already resolved shuffle and Repeat One, so it wins —
    // unless its file is gone, in which case the queue decides again below.
    if (upcomingTrackId != null) {
      const staged = queue.find((track) => track.id === upcomingTrackId);
      if (!staged || isPlayable(staged)) return upcomingTrackId;
    } else if (repeat === 'one') {
      return currentTrackId;
    }
  }

  const currentIndex = queue.findIndex((track) => track.id === currentTrackId);

  if (shuffle && queue.length > 1) {
    // Only tracks that can play take part in the draw, never the current one.
    const candidates: number[] = [];
    queue.forEach((track, index) => {
      if (index === currentIndex) return;
      if (!isPlayable(track)) return;
      candidates.push(index);
    });
    if (candidates.length > 0) {
      return queue[candidates[Math.floor(random() * candidates.length)]].id;
    }
  }

  const next = findPlayableTrack({
    queue,
    startIndex: currentIndex + 1,
    direction: 1,
    playable,
    // End of the queue: wrap around unless repeating is disabled.
    wrap: repeat !== 'off',
  });
  return next ? next.id : null;
}
