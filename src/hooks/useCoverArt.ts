import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useState } from 'react';
import { useI18n } from '../context/LanguageContext';
import type { Track } from '../types/audio';
import { getCachedCover, saveCachedCover, searchOnlineCoverArt } from '../services/mediaLookup';
import { updateLocalTrackMetadata } from '../services/localLibraryDb';
import { persistCoverBlob } from '../services/coverStore';
import { type AlbumCoverLayout } from '../utils/albumCoverLayout';
import { coverChangeReaches } from '../utils/coverTargets';
import { snapshotCover } from '../utils/coverUndo';

export interface CoverArtOptions {
  tracks: Track[];
  setTracks: Dispatch<SetStateAction<Track[]>>;
  /**
   * How the album of this track groups its picture, decided from its files.
   * Absent means `per-artist`, the cautious reading.
   */
  prepareAlbum?: (track: Track) => Promise<AlbumCoverLayout>;
}

/**
 * Online cover art for the library: per-track and batch lookups, with the
 * cache and the tracks the lookup is currently working on kept in state.
 */
export function useCoverArt({ tracks, setTracks, prepareAlbum }: CoverArtOptions) {
  const { t } = useI18n();
  const [downloadingCoverIds, setDownloadingCoverIds] = useState<Set<string>>(() => new Set());
  const [isBatchDownloadingCovers, setIsBatchDownloadingCovers] = useState<boolean>(false);
  const [coverErrors, setCoverErrors] = useState<Record<string, string>>({});

  /**
   * Applies a resolved cover URL to the target track and to the tracks of the
   * same record that still have none, keeping the bytes for the local ones.
   *
   * A record is its album plus the artist that owns it: on a compilation the
   * track artists differ, so one artist's picture never lands on another's
   * songs. `replace` is the correction path: the target and every track of the
   * record still showing that same picture get the new art and the new bytes.
   *
   * On a disc the whole album is one record, which is what the files said about
   * a compilation whose tracks share a folder and one embedded picture.
   */
  const applyCover = useCallback(
    (
      trackToFetch: Track,
      coverUrl: string,
      options?: { replace?: boolean; layout?: AlbumCoverLayout }
    ) => {
      const replace = options?.replace === true;
      const change = { replace, layout: options?.layout };
      setTracks((prev) =>
        prev.map((trk) => {
          if (!coverChangeReaches(trackToFetch, trk, change)) return trk;
          // A blob: URL is this session's picture: revoking it before the swap
          // drops the object instead of leaking it.
          if (replace && trk.coverUrl?.startsWith('blob:')) URL.revokeObjectURL(trk.coverUrl);
          // The picture the row showed is kept, so the change can be undone.
          const coverUndo = snapshotCover(trk) ?? {};
          if (trk.sourceType === 'file') {
            void updateLocalTrackMetadata(trk.id, {
              coverSource: 'online',
              coverRemoteUrl: coverUrl,
              coverOrigin: replace ? 'user' : 'auto',
              coverChecked: false,
              coverUndo,
            });
            // Keep the bytes too: the URL alone dies without a connection. The
            // key that comes back names this art, so an undo can find it again.
            // Only a row already showing this same picture skips the download.
            const keep = !replace && trk.coverSource === 'online' && trk.coverUrl === coverUrl;
            void persistCoverBlob(trk.id, coverUrl, { replace, keep }).then((key) => {
              if (!key) {
                // Nothing was stored for this picture: the row must stop
                // pointing at the one before it, or the next start (and the
                // next undo) would show that one instead.
                if (keep) return;
                void updateLocalTrackMetadata(trk.id, { coverKey: null });
                setTracks((latest) =>
                  latest.map((entry) =>
                    entry.id === trk.id && entry.coverUrl === coverUrl
                      ? { ...entry, localCoverKey: undefined }
                      : entry
                  )
                );
                return;
              }
              setTracks((latest) =>
                latest.map((entry) =>
                  entry.id === trk.id && entry.coverUrl === coverUrl
                    ? { ...entry, localCoverKey: key }
                    : entry
                )
              );
            });
          }
          return {
            ...trk,
            coverUrl,
            coverSource: 'online',
            coverOrigin: replace ? 'user' : 'auto',
            coverChecked: false,
            coverUndo,
          };
        })
      );
    },
    [setTracks]
  );

  const fetchCoverForTrack = useCallback(
    async (trackToFetch: Track, options?: { replace?: boolean }): Promise<boolean> => {
      const replace = options?.replace === true;
      // A blob URL is a cover already read from the library, so its bytes are
      // stored: downloading it again would only replace the same image. A
      // replacement is exactly the case where it must not be kept.
      if (!replace && trackToFetch.coverUrl?.startsWith('blob:')) return true;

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
        // A cover action is the moment to ask the files how their album groups.
        const layout = (await prepareAlbum?.(trackToFetch)) ?? 'per-artist';
        const cached = getCachedCover(
          trackToFetch.artist,
          trackToFetch.title,
          trackToFetch.album,
          trackToFetch.albumArtist
        );
        if (!replace && cached) {
          applyCover(trackToFetch, cached, { layout });
          return true;
        }

        // A replacement must not hand back the picture being replaced, whether
        // it came from the cache or straight from the lookup.
        const excludeUrls: string[] = [];
        if (replace) {
          if (trackToFetch.coverUrl && /^https?:/i.test(trackToFetch.coverUrl)) {
            excludeUrls.push(trackToFetch.coverUrl);
          }
          if (cached) excludeUrls.push(cached);
        }

        const result = await searchOnlineCoverArt({
          title: trackToFetch.title,
          artist: trackToFetch.artist,
          album: trackToFetch.album,
          albumArtist: trackToFetch.albumArtist,
          excludeUrls,
        });

        if (result?.coverUrl) {
          saveCachedCover(
            trackToFetch.artist,
            trackToFetch.title,
            result.coverUrl,
            trackToFetch.album,
            trackToFetch.albumArtist
          );
          applyCover(trackToFetch, result.coverUrl, { replace, layout });
          return true;
        }

        setCoverErrors((prev) => ({
          ...prev,
          [trackToFetch.id]: replace ? t.err.coverNotReplaced : t.err.coverNotFound,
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
    [applyCover, prepareAlbum, t.err.coverNotFound, t.err.coverNotReplaced]
  );

  const handleDownloadTrackCover = useCallback(
    (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target || downloadingCoverIds.has(trackId)) return;
      void fetchCoverForTrack(target);
    },
    [downloadingCoverIds, fetchCoverForTrack, tracks]
  );

  /**
   * Replaces a cover the listener says is not the artist's or the album's:
   * ignores what is stored, asks for a different picture and rewrites the bytes.
   */
  const handleReplaceTrackCover = useCallback(
    (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target || downloadingCoverIds.has(trackId)) return;
      void fetchCoverForTrack(target, { replace: true });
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
    handleReplaceTrackCover,
    handleDownloadAllMissingCovers,
  };
}
