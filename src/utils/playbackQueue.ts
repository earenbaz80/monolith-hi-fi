import type { RepeatMode } from '../types/audio';

export interface NextTrackInput<T extends { id: string | number }> {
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
}

/**
 * Decides which track plays next, or `null` when playback has to stop.
 *
 * Two rules that have bitten this player before:
 *
 * - A manual skip always moves forward, even with Repeat One active; only an
 *   automatic advance may replay the current track.
 * - Under shuffle, an advance never lands on the track that is already playing.
 */
export function computeNextTrackId<T extends { id: string | number }>({
  queue,
  currentTrackId,
  repeat,
  shuffle,
  manual,
  upcomingTrackId = null,
  random = Math.random,
}: NextTrackInput<T>): T['id'] | null {
  if (queue.length === 0) return null;

  if (!manual) {
    // The staged target already resolved shuffle and Repeat One, so it wins.
    if (upcomingTrackId) return upcomingTrackId;
    if (repeat === 'one') return currentTrackId;
  }

  if (shuffle && queue.length > 1) {
    const currentIndex = queue.findIndex((track) => track.id === currentTrackId);
    let nextIndex = currentIndex;
    do {
      nextIndex = Math.floor(random() * queue.length);
    } while (nextIndex === currentIndex);
    return queue[nextIndex]?.id ?? null;
  }

  const index = queue.findIndex((track) => track.id === currentTrackId);
  const nextIndex = index + 1;
  if (nextIndex < queue.length) {
    return queue[nextIndex].id;
  }
  // End of the queue: wrap around unless repeating is disabled.
  return repeat === 'off' ? null : queue[0].id;
}
