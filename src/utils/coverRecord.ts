import type { Track } from '../types/audio';

type CoverRecordTrack = Pick<Track, 'album' | 'albumArtist' | 'artist'>;

/** Artist that owns a record's art: the album artist, else the track artist. */
export function coverRecordArtist(track: CoverRecordTrack): string {
  return (track.albumArtist?.trim() || track.artist.trim()).toLowerCase();
}

/**
 * Two tracks share one picture only when the album and the artist that owns it
 * match. A compilation names one album with many track artists, so each artist
 * keeps its own art, the way Poweramp does it.
 */
export function isSameCoverRecord(a: CoverRecordTrack, b: CoverRecordTrack): boolean {
  return (
    a.album.trim().toLowerCase() === b.album.trim().toLowerCase() &&
    coverRecordArtist(a) === coverRecordArtist(b)
  );
}
