/**
 * The third-party lyrics app: a URL the console hands to the browser when the
 * track has no lyrics of its own and the online search finds nothing.
 *
 * It is a template, not a fixed address: `{artist}` and `{title}` are replaced
 * with the track's own values, URL-encoded, so one setting serves every song.
 * A template without placeholders opens as written (an app's home page), and
 * anything that is not an http(s) address is refused: the shell only takes
 * those outside the window, so a `spotify:` link would silently do nothing.
 */

export const LYRICS_APP_STORAGE_KEY = 'monolith-lyrics-app-v1';

export interface LyricsAppPreset {
  id: string;
  /** Shown on the Settings button; the app's own name, so it is not translated. */
  name: string;
  template: string;
}

/**
 * Lyrics sites people already use, so the setting does not require knowing URL
 * syntax: each one is a search for the track, and the field still takes any
 * other template.
 */
export const LYRICS_APP_PRESETS: LyricsAppPreset[] = [
  {
    id: 'musixmatch',
    name: 'Musixmatch',
    template: 'https://www.musixmatch.com/search?query={artist}%20{title}',
  },
  {
    id: 'genius',
    name: 'Genius',
    template: 'https://genius.com/search?q={artist}%20{title}',
  },
];

export interface LyricsAppTarget {
  artist: string;
  title: string;
}

/** The URL to open for this track, or null when there is nothing usable. */
export function buildLyricsAppUrl(template: string, target: LyricsAppTarget): string | null {
  const trimmed = template.trim();
  if (!trimmed) return null;
  const filled = trimmed
    .replace(/\{artist\}/gi, encodeURIComponent(target.artist))
    .replace(/\{title\}/gi, encodeURIComponent(target.title));
  try {
    const url = new URL(filled);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Whether Settings may store this template: an empty one clears the setting,
 * and anything else has to become an http(s) address once the placeholders
 * are filled, which is the same test the held Lyrics key applies later.
 */
export function isLyricsAppTemplate(template: string): boolean {
  const trimmed = template.trim();
  if (!trimmed) return true;
  return buildLyricsAppUrl(trimmed, { artist: 'artist', title: 'title' }) !== null;
}

/** Saved template, or an empty string when nothing was configured. */
export function loadLyricsAppUrl(): string {
  try {
    return localStorage.getItem(LYRICS_APP_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** An empty value clears the setting instead of storing a blank template. */
export function saveLyricsAppUrl(url: string): void {
  try {
    const trimmed = url.trim();
    if (trimmed) {
      localStorage.setItem(LYRICS_APP_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(LYRICS_APP_STORAGE_KEY);
    }
  } catch {
    // Storage can be full or blocked; the setting then lasts the session.
  }
}

/** Opens the configured app in a new tab; false when it is not configured. */
export function openLyricsApp(template: string, target: LyricsAppTarget): boolean {
  const url = buildLyricsAppUrl(template, target);
  if (!url) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}
