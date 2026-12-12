import {
  detectAudioFormat,
  formatBitDepthLabel,
  formatSampleRateLabel,
  readAudioFormat,
} from '../utils/audioFormat';
import { probeAudioDuration } from '../utils/audioDuration';
import { extractAudioMetadata, parseFilenameArtistTitle } from '../utils/audioMetadata';

/**
 * Fields worth rereading when a linked file changed on disk (re-encoded,
 * re-tagged, trimmed). The caller keeps the track identity: id, index, cover,
 * playlists and history stay as they are.
 */
export interface RefreshedTrackMetadata {
  duration?: number;
  format?: string;
  sampleRate?: string;
  bitDepth?: string;
  sourceSampleRate?: number;
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  genre?: string;
}

export async function readRefreshedTrackMetadata(params: {
  file: File;
  /** URL already created for this file; the reader never revokes it. */
  objectUrl: string;
  /** Device rate, used only when the header cannot be read. */
  fallbackSampleRate: number;
}): Promise<RefreshedTrackMetadata> {
  const [duration, meta, formatInfo] = await Promise.all([
    probeAudioDuration(params.objectUrl),
    extractAudioMetadata(params.file).catch(() => null),
    readAudioFormat(params.file).catch(() => null),
  ]);

  const parsedName = parseFilenameArtistTitle(params.file.name);
  const nativeRate = formatInfo?.sampleRate ?? null;
  const fields: RefreshedTrackMetadata = {
    format: formatInfo?.format ?? detectAudioFormat(params.file.name),
    sampleRate: formatSampleRateLabel(nativeRate) ?? `${Math.round(params.fallbackSampleRate / 1000)} kHz`,
    bitDepth: formatBitDepthLabel(formatInfo),
  };

  if (duration !== null) fields.duration = duration;
  if (nativeRate) fields.sourceSampleRate = nativeRate;

  // Tags win, the file name is the fallback, and whatever the old read found
  // stays when the new file carries neither (a stripped tag is not a rename).
  const title = meta?.title || parsedName.title;
  const artist = meta?.artist || parsedName.artist;
  const album = meta?.album;
  const albumArtist = meta?.albumArtist?.trim();
  const genre = meta?.genre?.trim();
  if (title) fields.title = title.toUpperCase();
  if (artist) fields.artist = artist.toUpperCase();
  if (album) fields.album = album.toUpperCase();
  if (albumArtist) fields.albumArtist = albumArtist.toUpperCase();
  if (genre) fields.genre = genre;

  return fields;
}

