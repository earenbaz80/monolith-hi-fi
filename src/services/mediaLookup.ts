export interface OnlineCoverResult {
  coverUrl: string;
  source: string;
  matchedAlbum?: string;
  matchedArtist?: string;
}

export interface OnlineLyricsResult {
  lyrics: string;
  syncedLyrics?: string;
  source: string;
}

const COVER_CACHE_KEY = 'monolith-covers-cache-v2';
const LYRICS_CACHE_KEY = 'monolith-lyrics-cache-v2';
// localStorage is a ~5 MB shared budget: keep the catalogues bounded so a big
// library can never push the cache into the quota and break persistence.
const MAX_COVER_ENTRIES = 240;
// Lyrics are far larger per entry than a cover URL.
const MAX_LYRICS_ENTRIES = 80;

const GENERIC_ARTISTS = new Set([
  '',
  'archivo local',
  'desconocido',
  'unknown',
  'unknown artist',
  'various artists',
]);

const GENERIC_ALBUMS = new Set([
  '',
  'memoria android',
  'unknown album',
  'desconocido',
  'singles',
]);

export function sanitizeSearchText(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((official|audio|video|lyrics|lyric video|hd|4k|remastered|hq|320kbps|flac)[^)]*\)/gi, ' ')
    .replace(/\b(feat\.?|ft\.?|prod\.?)\b.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isGenericArtist(artist?: string): boolean {
  return GENERIC_ARTISTS.has((artist ?? '').trim().toLowerCase());
}

export function isGenericAlbum(album?: string): boolean {
  return GENERIC_ALBUMS.has((album ?? '').trim().toLowerCase());
}

export function buildTrackCacheKey(artist: string, title: string): string {
  const normArtist = sanitizeSearchText(artist).toLowerCase();
  const normTitle = sanitizeSearchText(title).toLowerCase();
  return `${normArtist}::${normTitle}`;
}

interface CacheEntry<T> {
  value: T;
  /** Insertion time, used to evict the oldest entries first. */
  at: number;
}

type CacheStore<T> = Record<string, CacheEntry<T>>;

function readCache<T>(storageKey: string): CacheStore<T> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as CacheStore<T>) : {};
  } catch {
    return {};
  }
}

function writeCache<T>(storageKey: string, store: CacheStore<T>, maxEntries: number): void {
  const trimTo = (record: CacheStore<T>, limit: number): CacheStore<T> => {
    const keys = Object.keys(record).sort((a, b) => record[a].at - record[b].at);
    const next: CacheStore<T> = {};
    for (const key of keys.slice(Math.max(0, keys.length - limit))) {
      next[key] = record[key];
    }
    return next;
  };

  let candidate = trimTo(store, maxEntries);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(candidate));
      return;
    } catch {
      // Quota exceeded: halve the cache and retry before giving up.
      const size = Object.keys(candidate).length;
      if (size <= 1) return;
      candidate = trimTo(candidate, Math.floor(size / 2));
    }
  }
}

/**
 * Album entries belong to a record, not to a name: a compilation shares its
 * album title across artists, and one artist's picture must not answer for
 * another. The owner is the album artist, or the track artist when there is
 * none, which is the pair Poweramp uses to link songs into an album.
 */
function buildAlbumCacheKey(album: string, owner: string): string {
  return `album::${sanitizeSearchText(album).toLowerCase()}::${sanitizeSearchText(owner).toLowerCase()}`;
}

/**
 * Artist that owns an album entry. A generic album artist ("Various Artists")
 * is written on every track of a compilation and names no owner, so the track
 * artist answers instead and one song's picture never covers another's.
 */
function albumOwner(albumArtist: string | undefined, artist: string): string {
  const named = albumArtist?.trim() ?? '';
  return named && !isGenericArtist(named) ? named : artist;
}

export function getCachedCover(
  artist: string,
  title: string,
  album?: string,
  albumArtist?: string
): string | undefined {
  const cache = readCache<string>(COVER_CACHE_KEY);
  const trackKey = buildTrackCacheKey(artist, title);
  if (cache[trackKey]?.value) return cache[trackKey].value;
  if (album && !isGenericAlbum(album)) {
    const albumKey = buildAlbumCacheKey(album, albumOwner(albumArtist, artist));
    if (cache[albumKey]?.value) return cache[albumKey].value;
  }
  return undefined;
}

export function saveCachedCover(
  artist: string,
  title: string,
  coverUrl: string,
  album?: string,
  albumArtist?: string
): void {
  const cache = readCache<string>(COVER_CACHE_KEY);
  const at = Date.now();
  cache[buildTrackCacheKey(artist, title)] = { value: coverUrl, at };
  if (album && !isGenericAlbum(album)) {
    cache[buildAlbumCacheKey(album, albumOwner(albumArtist, artist))] = { value: coverUrl, at };
  }
  writeCache(COVER_CACHE_KEY, cache, MAX_COVER_ENTRIES);
}

export function getCachedLyrics(
  artist: string,
  title: string
): { lyrics: string; syncedLyrics?: string } | undefined {
  const cache = readCache<{ lyrics: string; syncedLyrics?: string }>(LYRICS_CACHE_KEY);
  return cache[buildTrackCacheKey(artist, title)]?.value;
}

export function saveCachedLyrics(
  artist: string,
  title: string,
  lyrics: string,
  syncedLyrics?: string
): void {
  const cache = readCache<{ lyrics: string; syncedLyrics?: string }>(LYRICS_CACHE_KEY);
  cache[buildTrackCacheKey(artist, title)] = { value: { lyrics, syncedLyrics }, at: Date.now() };
  writeCache(LYRICS_CACHE_KEY, cache, MAX_LYRICS_ENTRIES);
}

/** Covers are 600x600 at most; anything bigger is not an album cover. */
const MAX_COVER_BYTES = 8 * 1024 * 1024;

/**
 * Fetches the bytes behind an online cover so local tracks can keep showing it
 * offline. Returns null for anything that is not a reasonably sized image, so a
 * failing host never stores junk in the library.
 */
export async function downloadCoverBlob(url: string): Promise<Blob | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetchWithTimeout(url, 10000);
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('image/')) return null;
    const blob = await res.blob();
    if (blob.size === 0 || blob.size > MAX_COVER_BYTES) return null;
    return blob;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

/** Covers compare by URL without the query string a CDN may append. */
function coverUrlKey(url: string): string {
  return url.split('?')[0].toLowerCase();
}

export async function searchOnlineCoverArt(params: {
  title: string;
  artist?: string;
  album?: string;
  /** Owner of the record; a compilation's "Various Artists" is not a name. */
  albumArtist?: string;
  /**
   * URLs to skip. Asking again for a cover that turned out to be the wrong one
   * passes the current picture here so the next candidate, not the same hit,
   * comes back.
   */
  excludeUrls?: string[];
}): Promise<OnlineCoverResult | null> {
  const excluded = new Set((params.excludeUrls ?? []).map(coverUrlKey));
  const cleanTitle = sanitizeSearchText(params.title);
  const cleanArtist = isGenericArtist(params.artist)
    ? ''
    : sanitizeSearchText(params.artist ?? '');
  const cleanAlbum = isGenericAlbum(params.album)
    ? ''
    : sanitizeSearchText(params.album ?? '');
  const cleanAlbumArtist = isGenericArtist(params.albumArtist)
    ? ''
    : sanitizeSearchText(params.albumArtist ?? '');

  // The album is searched under the artist that owns it; a compilation without
  // that tag falls back to the track artist.
  const queryParts = [cleanAlbumArtist || cleanArtist, cleanAlbum || cleanTitle].filter(Boolean);
  const primaryQuery = queryParts.join(' ').trim() || cleanTitle;
  if (!primaryQuery) return null;

  // 1. iTunes Search API (fast, CORS-enabled, high-res 600x600 artwork)
  const queriesToTry = [primaryQuery];
  if (cleanArtist && cleanTitle && primaryQuery !== `${cleanArtist} ${cleanTitle}`) {
    queriesToTry.push(`${cleanArtist} ${cleanTitle}`);
  }
  if (cleanTitle && !queriesToTry.includes(cleanTitle)) {
    queriesToTry.push(cleanTitle);
  }

  for (const q of queriesToTry) {
    try {
      const res = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=album,song&limit=6`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{
            artworkUrl100?: string;
            collectionName?: string;
            artistName?: string;
          }>;
        };
        for (const item of data.results ?? []) {
          const artwork = item.artworkUrl100;
          if (!artwork || !artwork.startsWith('https://')) continue;
          const highRes = artwork.replace(/100x100bb/i, '600x600bb');
          if (excluded.has(coverUrlKey(highRes)) || excluded.has(coverUrlKey(artwork))) continue;
          return {
            coverUrl: highRes,
            source: 'iTunes',
            matchedAlbum: item.collectionName,
            matchedArtist: item.artistName,
          };
        }
      }
    } catch {
      // continue to next query or fallback
    }
  }

  // 2. MusicBrainz + Cover Art Archive fallback
  try {
    const mbTerms: string[] = [];
    if (cleanAlbum) mbTerms.push(`release:"${cleanAlbum}"`);
    else if (cleanTitle) mbTerms.push(`release:"${cleanTitle}"`);
    if (cleanArtist) mbTerms.push(`artist:"${cleanArtist}"`);
    const mbQuery = mbTerms.join(' AND ') || cleanTitle;

    const mbRes = await fetchWithTimeout(
      `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(mbQuery)}&fmt=json&limit=4`
    );
    if (mbRes.ok) {
      const mbData = (await mbRes.json()) as {
        releases?: Array<{ id?: string; title?: string }>;
      };
      for (const rel of mbData.releases ?? []) {
        if (!rel.id) continue;
        try {
          const artRes = await fetchWithTimeout(
            `https://coverartarchive.org/release/${encodeURIComponent(rel.id)}/front-500`,
            6000
          );
          if (artRes.ok && artRes.url.startsWith('https://') && !excluded.has(coverUrlKey(artRes.url))) {
            return {
              coverUrl: artRes.url,
              source: 'Cover Art Archive',
              matchedAlbum: rel.title,
            };
          }
        } catch {
          // check next release
        }
      }
    }
  } catch {
    // ignore network errors
  }

  return null;
}

export async function searchOnlineLyrics(params: {
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
}): Promise<OnlineLyricsResult | null> {
  const cleanTitle = sanitizeSearchText(params.title);
  const cleanArtist = isGenericArtist(params.artist)
    ? ''
    : sanitizeSearchText(params.artist ?? '');
  const cleanAlbum = isGenericAlbum(params.album)
    ? ''
    : sanitizeSearchText(params.album ?? '');

  if (!cleanTitle) return null;

  // 1. LRCLIB exact match (supports both synced LRC and plain lyrics)
  if (cleanArtist) {
    try {
      const searchParams = new URLSearchParams({
        artist_name: cleanArtist,
        track_name: cleanTitle,
      });
      if (cleanAlbum) searchParams.set('album_name', cleanAlbum);
      if (params.duration && params.duration > 10) {
        searchParams.set('duration', String(Math.round(params.duration)));
      }

      const res = await fetchWithTimeout(`https://lrclib.net/api/get?${searchParams.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as {
          plainLyrics?: string | null;
          syncedLyrics?: string | null;
        };
        if (data.syncedLyrics || data.plainLyrics) {
          return {
            lyrics: (data.plainLyrics || data.syncedLyrics || '').trim(),
            syncedLyrics: data.syncedLyrics?.trim() || undefined,
            source: 'LRCLIB',
          };
        }
      }
    } catch {
      // fall through to LRCLIB search
    }
  }

  // 2. LRCLIB broad search
  try {
    const query = [cleanArtist, cleanTitle].filter(Boolean).join(' ');
    const res = await fetchWithTimeout(
      `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`
    );
    if (res.ok) {
      const items = (await res.json()) as Array<{
        plainLyrics?: string | null;
        syncedLyrics?: string | null;
      }>;
      const match = items.find((item) => Boolean(item.syncedLyrics || item.plainLyrics));
      if (match) {
        return {
          lyrics: (match.plainLyrics || match.syncedLyrics || '').trim(),
          syncedLyrics: match.syncedLyrics?.trim() || undefined,
          source: 'LRCLIB',
        };
      }
    }
  } catch {
    // fall through to Lyrics.ovh
  }

  // 3. Lyrics.ovh fallback (when artist + title are known)
  if (cleanArtist) {
    try {
      const res = await fetchWithTimeout(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { lyrics?: string };
        if (data.lyrics && data.lyrics.trim().length > 0) {
          return {
            lyrics: data.lyrics.trim(),
            source: 'Lyrics.ovh',
          };
        }
      }
    } catch {
      // no match
    }
  }

  return null;
}
