import { Capacitor } from '@capacitor/core';

/**
 * The third-party lyrics app: a URL the console hands to the system when the
 * track has no lyrics of its own and the online search finds nothing.
 *
 * It is a template, not a fixed address: `{artist}` and `{title}` are replaced
 * with the track's own values, URL-encoded, so one setting serves every song.
 * A template without placeholders opens as written (an app's home page).
 *
 * A web address opens the browser, and a deep link such as `spotify:search:`
 * opens the app registered for that scheme, which is what Poweramp hands over
 * on mobile. Only schemes that would run code or read the device instead of
 * opening something are refused.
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

/**
 * Schemes that do not open an app: they run code or reach storage, so a
 * template could execute inside whatever window it is handed to.
 */
const BLOCKED_SCHEMES = new Set([
  'javascript',
  'vbscript',
  'data',
  'file',
  'blob',
  'filesystem',
  'about',
  'chrome',
  'chrome-extension',
]);

/** The URL to open for this track, or null when there is nothing usable. */
export function buildLyricsAppUrl(template: string, target: LyricsAppTarget): string | null {
  const trimmed = template.trim();
  if (!trimmed) return null;
  const filled = trimmed
    .replace(/\{artist\}/gi, encodeURIComponent(target.artist))
    .replace(/\{title\}/gi, encodeURIComponent(target.title));
  try {
    const url = new URL(filled);
    const scheme = url.protocol.replace(/:$/, '').toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      if (!/^[a-z][a-z0-9+.-]*$/.test(scheme) || BLOCKED_SCHEMES.has(scheme)) return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Whether Settings may store this template: an empty one clears the setting,
 * and anything else has to become an address or a deep link once the
 * placeholders are filled, which is the same test the held Lyrics key applies.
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

export type LyricsAppOpener = (url: string) => void;

/**
 * Leaves the app for `url`. The mobile shells intercept a main-frame
 * navigation and hand the URL to the system, which opens the browser or the
 * app registered for the scheme; `window.open` cannot be used there, because
 * the Android WebView has multiple windows disabled and returns null. A plain
 * browser gets the new tab it always got.
 */
export const defaultLyricsAppOpener: LyricsAppOpener = (url) => {
  if (Capacitor.isNativePlatform()) {
    window.location.assign(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
};

/** Opens the configured app; false when it is not configured or not usable. */
export function openLyricsApp(
  template: string,
  target: LyricsAppTarget,
  open: LyricsAppOpener = defaultLyricsAppOpener
): boolean {
  const url = buildLyricsAppUrl(template, target);
  if (!url) return false;
  open(url);
  return true;
}
