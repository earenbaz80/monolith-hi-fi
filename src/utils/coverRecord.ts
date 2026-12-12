import { isGenericArtist } from './genericNames';
import type { Track } from '../types/audio';

/** The two names that decide which record a picture belongs to. */
type RecordOwner = Pick<Track, 'albumArtist' | 'artist'>;
type CoverRecordTrack = RecordOwner & Pick<Track, 'album'>;

/**
 * Artist that owns a record's art: the album artist, else the track artist.
 *
 * "Various Artists" and the like name no owner: every track of a compilation
 * carries it, so trusting it would hand one artist's picture to the rest.
 */
export function coverRecordArtist(track: RecordOwner): string {
  const albumArtist = track.albumArtist?.trim() ?? '';
  const owner = albumArtist && !isGenericArtist(albumArtist) ? albumArtist : track.artist;
  return owner.trim().toLowerCase();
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
