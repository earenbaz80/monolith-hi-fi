/**
 * Favourite tracks.
 *
 * Only the ids are stored, the same way the queue order and the playlists do:
 * a favourite is a note about the track, not a copy of it, so it survives a
 * metadata refresh and goes away with the track itself. The stored value is
 * re-read on every load, so a hand-edited or half-written list degrades to an
 * empty one instead of breaking the deck.
 */
export const FAVORITES_STORAGE_KEY = 'monolith-favorites-v1';

export function parseFavoriteIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    for (const value of parsed) {
      if (typeof value === 'string' && value.trim()) seen.add(value);
    }
    return [...seen];
  } catch {
    return [];
  }
}

/** Adds or removes one id, keeping the order the rest were favourited in. */
export function toggleFavoriteId(ids: readonly string[], trackId: string): string[] {
  if (!trackId) return [...ids];
  return ids.includes(trackId) ? ids.filter((id) => id !== trackId) : [...ids, trackId];
}
