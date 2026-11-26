import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useRef, useState } from 'react';
import { useI18n } from '../context/LanguageContext';
import type { Track } from '../types/audio';
import { getCachedLyrics, saveCachedLyrics, searchOnlineLyrics } from '../services/mediaLookup';
import { updateLocalTrackMetadata } from '../services/localLibraryDb';

export interface LyricsOptions {
  setTracks: Dispatch<SetStateAction<Track[]>>;
}

/**
 * Lyrics lookup for the library: offline cache first, online search as a
 * fallback, plus the per-track loading/error state the panels render.
 */
export function useLyrics({ setTracks }: LyricsOptions) {
  const { t } = useI18n();
  const [lyricsLoadingIds, setLyricsLoadingIds] = useState<Set<string>>(() => new Set());
  const [lyricsErrors, setLyricsErrors] = useState<Record<string, string>>({});
  const autoSearchedLyricsIdsRef = useRef<Set<string>>(new Set());

  const fetchLyricsForTrack = useCallback(
    async (target: Track, overrideArtist?: string, overrideTitle?: string) => {
      const isManual = overrideArtist !== undefined || overrideTitle !== undefined;
      if (!isManual && (target.lyrics || target.syncedLyrics)) {
        return;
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
          return;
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
    },
    [setTracks, t.lyrics.notFoundError]
  );

  return {
    lyricsLoadingIds,
    lyricsErrors,
    autoSearchedLyricsIdsRef,
    fetchLyricsForTrack,
  };
}
