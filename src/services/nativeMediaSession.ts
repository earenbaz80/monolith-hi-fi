import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { Track } from '../types/audio';

/**
 * Android's MediaSession, exposed by the bundled Capacitor plugin.
 *
 * A WebView does not publish a session to the system by itself, so without this
 * bridge the lock screen, the Bluetooth (AVRCP) buttons and the voice assistant
 * have nothing to drive on the installed app. The native side only mirrors what
 * is playing and forwards the commands; every decision stays in the web layer.
 */
interface NativeMediaSessionPayload {
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  /** Seconds. */
  position: number;
  /** Seconds. */
  duration: number;
  /** JPEG thumbnail as a data URL; absent when the cover cannot be read. */
  artwork?: string;
}

export interface NativeMediaAction {
  action: 'play' | 'pause' | 'stop' | 'next' | 'prev' | 'seek';
  /** Seconds, only present for `seek`. */
  seekTime?: number;
}

interface NativeMediaSessionPlugin {
  update(options: NativeMediaSessionPayload): Promise<void>;
  clear(): Promise<void>;
  addListener(
    eventName: 'mediaAction',
    listener: (data: NativeMediaAction) => void
  ): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<NativeMediaSessionPlugin>('NativeMediaSession');

/**
 * Longest edge of the artwork sent to the system. A notification's large icon
 * is 64dp and the lock screen shows it a bit bigger; 320px covers both at every
 * density without carrying a megabyte of JPEG through the bridge.
 */
const ARTWORK_MAX_PX = 320;
const ARTWORK_QUALITY = 0.82;
/** A cover that never loads must not hold the title and play state hostage. */
const ARTWORK_TIMEOUT_MS = 2000;

/** Resolved thumbnails by cover URL: a track usually updates several times. */
const artworkCache = new Map<string, Promise<string | null>>();
/** Every local cover has its own blob URL, so the cache needs a bound. */
const ARTWORK_CACHE_LIMIT = 32;

/** Guards the async artwork step: only the newest state may reach the system. */
let latestUpdateId = 0;

/** True only in the Android shell: iOS and the web have no native session here. */
export function isNativeMediaSessionAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      image.src = '';
      reject(new Error('cover timeout'));
    }, ARTWORK_TIMEOUT_MS);

    // Blob and data URLs are same-origin; a remote cover only survives the
    // canvas if the server allows CORS, and the request falls back to no art.
    if (/^https?:/i.test(src)) image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error('cover'));
    };
    image.src = src;
  });
}

/**
 * Draws the cover into a canvas and returns it as a JPEG data URL.
 *
 * This is the only way to get a `blob:` cover — which is what every local file
 * uses — out of the WebView: Java cannot resolve a blob URL, and downloading it
 * again would tie the notification to the network. Everything happens in memory
 * and offline. A tainted canvas (a remote cover without CORS) throws on
 * `toDataURL`, which simply leaves the notification without art.
 */
async function toArtworkDataUrl(url: string): Promise<string | null> {
  try {
    const image = await loadImage(url);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (width <= 0 || height <= 0) return null;

    const scale = Math.min(1, ARTWORK_MAX_PX / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    return canvas.toDataURL('image/jpeg', ARTWORK_QUALITY);
  } catch {
    return null;
  }
}

function resolveArtwork(url: string | undefined): Promise<string | null> {
  if (!url) return Promise.resolve(null);
  const cached = artworkCache.get(url);
  if (cached) return cached;

  if (artworkCache.size >= ARTWORK_CACHE_LIMIT) {
    // Map keeps insertion order: the first key is the least recently added.
    const oldest = artworkCache.keys().next().value;
    if (oldest !== undefined) artworkCache.delete(oldest);
  }

  const pending = toArtworkDataUrl(url);
  artworkCache.set(url, pending);
  return pending;
}

export function updateNativeMediaSession(
  track: Pick<Track, 'title' | 'artist' | 'album' | 'coverUrl'>,
  isPlaying: boolean,
  currentTime: number,
  duration: number
): void {
  if (!isNativeMediaSessionAvailable()) return;

  const updateId = ++latestUpdateId;
  void resolveArtwork(track.coverUrl).then((artwork) => {
    // A newer track already pushed its own state: this one is stale.
    if (updateId !== latestUpdateId) return;
    void plugin
      .update({
        title: track.title,
        artist: track.artist,
        album: track.album,
        playing: isPlaying,
        position: Math.max(0, currentTime),
        duration: Math.max(0, duration),
        artwork: artwork ?? undefined,
      })
      .catch(() => {
        // A refused update must never interrupt playback; the session keeps the
        // last state it was given.
      });
  });
}

export function clearNativeMediaSession(): void {
  if (!isNativeMediaSessionAvailable()) return;
  // A pending artwork must not land after the session is gone.
  latestUpdateId += 1;
  void plugin.clear().catch(() => {});
}

export async function onNativeMediaAction(
  listener: (data: NativeMediaAction) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeMediaSessionAvailable()) return null;
  try {
    return await plugin.addListener('mediaAction', listener);
  } catch {
    return null;
  }
}
