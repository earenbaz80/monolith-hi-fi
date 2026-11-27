import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useRef, useState } from 'react';
import { useI18n } from '../context/LanguageContext';
import type { Track } from '../types/audio';
import { getCachedLyrics, saveCachedLyrics, searchOnlineLyrics } from '../services/mediaLookup';
import {
  createLyricsPrefetchQueue,
  type LyricsPrefetchQueue,
} from '../services/lyricsPrefetch';
import { updateLocalTrackMetadata } from '../services/localLibraryDb';

export interface LyricsOptions {
  tracks: Track[];
  setTracks: Dispatch<SetStateAction<Track[]>>;
}

/**
 * Lyrics lookup for the library: offline cache first, online search as a
 * fallback, plus the per-track loading/error state the panels render.
 *
 * Everything online goes through a single queue, so an import of hundreds of
 * tracks (or the "complete lyrics" button) asks LRCLIB one track at a time
 * instead of firing a request per file.
 */
export function useLyrics({ tracks, setTracks }: LyricsOptions) {
  const { t } = useI18n();
  const [lyricsLoadingIds, setLyricsLoadingIds] = useState<Set<string>>(() => new Set());
  const [lyricsErrors, setLyricsErrors] = useState<Record<string, string>>({});
  const [isBatchDownloadingLyrics, setIsBatchDownloadingLyrics] = useState<boolean>(false);
  const autoSearchedLyricsIdsRef = useRef<Set<string>>(new Set());

  const fetchLyricsForTrack = useCallback(
    async (
      target: Track,
      overrideArtist?: string,
      overrideTitle?: string
    ): Promise<boolean> => {
      const isManual = overrideArtist !== undefined || overrideTitle !== undefined;
      if (!isManual && (target.lyrics || target.syncedLyrics)) {
        return true;
      }

      const searchArtist = (overrideArtist ?? target.artist).trim();
      const searchTitle = (overrideTitle ?? target.title).trim();

      if (!isManual) {
        const cached = getCachedLyrics(searchArtist, searchTitle);
        if (cached) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === target.id
                ? {
                    ...t,
                    lyrics: cached.lyrics,
                    syncedLyrics: cached.syncedLyrics,
                    lyricsSource: 'offline',
                  }
                : t
            )
          );
          return true;
        }
      }

      setLyricsLoadingIds((prev) => {
        const next = new Set(prev);
        next.add(target.id);
        return next;
      });
      setLyricsErrors((prev) => {
        if (!prev[target.id]) return prev;
        const next = { ...prev };
        delete next[target.id];
        return next;
      });

      let found = false;
      try {
        const result = await searchOnlineLyrics({
          artist: searchArtist,
          title: searchTitle,
          album: target.album,
          duration: target.duration,
        });

        if (result) {
          saveCachedLyrics(searchArtist, searchTitle, result.lyrics, result.syncedLyrics);
          saveCachedLyrics(target.artist, target.title, result.lyrics, result.syncedLyrics);
          if (target.sourceType === 'file') {
            void updateLocalTrackMetadata(target.id, {
              lyrics: result.lyrics,
              syncedLyrics: result.syncedLyrics,
              lyricsSource: 'online',
            });
          }
          setTracks((prev) =>
            prev.map((t) =>
              t.id === target.id
                ? {
                    ...t,
                    lyrics: result.lyrics,
                    syncedLyrics: result.syncedLyrics,
                    lyricsSource: 'online',
                  }
                : t
            )
          );
          found = true;
        } else {
          setLyricsErrors((prev) => ({
            ...prev,
            [target.id]: t.lyrics.notFoundError,
          }));
        }
      } finally {
        setLyricsLoadingIds((prev) => {
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
      }
      return found;
    },
    [setTracks, t.lyrics.notFoundError]
  );

  // The queue outlives every render, so it reads the latest lookup through a ref
  // instead of capturing the first one (which would freeze an old dictionary
  // reference and an old error message).
  const fetchLyricsRef = useRef(fetchLyricsForTrack);
  fetchLyricsRef.current = fetchLyricsForTrack;

  const queueRef = useRef<LyricsPrefetchQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = createLyricsPrefetchQueue({
      lookup: (track) => fetchLyricsRef.current(track),
    });
  }

  /** Queues the tracks that still have no lyrics; returns how many were added. */
  const enqueueLyricsPrefetch = useCallback((candidates: Track[]): number => {
    const queue = queueRef.current;
    if (!queue) return 0;
    const missing = candidates.filter((track) => !track.lyrics && !track.syncedLyrics);
    return queue.enqueue(missing);
  }, []);

  const handleDownloadAllMissingLyrics = useCallback(async () => {
    const queue = queueRef.current;
    if (!queue || isBatchDownloadingLyrics) return;
    const missing = tracks.filter((track) => !track.lyrics && !track.syncedLyrics);
    if (missing.length === 0) return;

    setIsBatchDownloadingLyrics(true);
    try {
      queue.enqueue(missing);
      await queue.drain();
    } finally {
      setIsBatchDownloadingLyrics(false);
    }
  }, [isBatchDownloadingLyrics, tracks]);

  return {
    lyricsLoadingIds,
    lyricsErrors,
    autoSearchedLyricsIdsRef,
    fetchLyricsForTrack,
    enqueueLyricsPrefetch,
    isBatchDownloadingLyrics,
    handleDownloadAllMissingLyrics,
  };
}
