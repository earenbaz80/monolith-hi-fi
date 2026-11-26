import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useState } from 'react';
import { useI18n } from '../context/LanguageContext';
import type { Track } from '../types/audio';
import {
  getCachedCover,
  isGenericAlbum,
  saveCachedCover,
  searchOnlineCoverArt,
} from '../services/mediaLookup';
import { updateLocalTrackMetadata } from '../services/localLibraryDb';
import { persistCoverBlob } from '../services/coverStore';

export interface CoverArtOptions {
  tracks: Track[];
  setTracks: Dispatch<SetStateAction<Track[]>>;
}

/**
 * Online cover art for the library: per-track and batch lookups, with the
 * cache and the tracks the lookup is currently working on kept in state.
 */
export function useCoverArt({ tracks, setTracks }: CoverArtOptions) {
  const { t } = useI18n();
  const [downloadingCoverIds, setDownloadingCoverIds] = useState<Set<string>>(() => new Set());
  const [isBatchDownloadingCovers, setIsBatchDownloadingCovers] = useState<boolean>(false);
  const [coverErrors, setCoverErrors] = useState<Record<string, string>>({});

  const fetchCoverForTrack = useCallback(
    async (trackToFetch: Track): Promise<boolean> => {
      setDownloadingCoverIds((prev) => {
        const next = new Set(prev);
        next.add(trackToFetch.id);
        return next;
      });
      setCoverErrors((prev) => {
        if (!prev[trackToFetch.id]) return prev;
        const next = { ...prev };
        delete next[trackToFetch.id];
        return next;
      });

      try {
        const cached = getCachedCover(
          trackToFetch.artist,
          trackToFetch.title,
          trackToFetch.album
        );
        if (cached) {
          setTracks((prev) =>
            prev.map((trk) => {
              const matched =
                trk.id === trackToFetch.id ||
                (!trk.coverUrl &&
                  !isGenericAlbum(trackToFetch.album) &&
                  trk.album.toLowerCase() === trackToFetch.album.toLowerCase());
              if (!matched) return trk;
              if (trk.sourceType === 'file') {
                void updateLocalTrackMetadata(trk.id, {
                  coverSource: 'online',
                  coverRemoteUrl: cached,
                });
                // Keep the bytes too: the URL alone dies without a connection.
                void persistCoverBlob(trk.id, cached);
              }
              return { ...trk, coverUrl: cached, coverSource: 'online' };
            })
          );
          return true;
        }

        const result = await searchOnlineCoverArt({
          title: trackToFetch.title,
          artist: trackToFetch.artist,
          album: trackToFetch.album,
        });

        if (result?.coverUrl) {
          saveCachedCover(
            trackToFetch.artist,
            trackToFetch.title,
            result.coverUrl,
            trackToFetch.album
          );
          setTracks((prev) =>
            prev.map((trk) => {
              const matched =
                trk.id === trackToFetch.id ||
                (!trk.coverUrl &&
                  !isGenericAlbum(trackToFetch.album) &&
                  trk.album.toLowerCase() === trackToFetch.album.toLowerCase());
              if (!matched) return trk;
              if (trk.sourceType === 'file') {
                void updateLocalTrackMetadata(trk.id, {
                  coverSource: 'online',
                  coverRemoteUrl: result.coverUrl,
                });
                void persistCoverBlob(trk.id, result.coverUrl);
              }
              return { ...trk, coverUrl: result.coverUrl, coverSource: 'online' };
            })
          );
          return true;
        }

        setCoverErrors((prev) => ({
          ...prev,
          [trackToFetch.id]: t.err.coverNotFound,
        }));
        return false;
      } finally {
        setDownloadingCoverIds((prev) => {
          const next = new Set(prev);
          next.delete(trackToFetch.id);
          return next;
        });
      }
    },
    [setTracks, t.err.coverNotFound]
  );

  const handleDownloadTrackCover = useCallback(
    (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target || downloadingCoverIds.has(trackId)) return;
      void fetchCoverForTrack(target);
    },
    [downloadingCoverIds, fetchCoverForTrack, tracks]
  );

  const handleDownloadAllMissingCovers = useCallback(async () => {
    const missing = tracks.filter((t) => !t.coverUrl);
    if (missing.length === 0 || isBatchDownloadingCovers) return;
    setIsBatchDownloadingCovers(true);
    try {
      for (const trk of missing) {
        await fetchCoverForTrack(trk);
      }
    } finally {
      setIsBatchDownloadingCovers(false);
    }
  }, [fetchCoverForTrack, isBatchDownloadingCovers, tracks]);

  return {
    downloadingCoverIds,
    isBatchDownloadingCovers,
    coverErrors,
    fetchCoverForTrack,
    handleDownloadTrackCover,
    handleDownloadAllMissingCovers,
  };
}
