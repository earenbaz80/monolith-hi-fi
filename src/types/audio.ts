export type GainMode = 'LOW' | 'HIGH' | 'TURBO';
export type RepeatMode = 'off' | 'all' | 'one';
export type ActiveTab = 'player' | 'library' | 'eq' | 'spectrum';

export interface SynthPreset {
  rootMidi: number;
  scaleIntervals: number[];
  bpm: number;
  padWaveform: OscillatorType;
  arpWaveform: OscillatorType;
  cutoffHz: number;
  chords: number[][];
}

/** A cover a track showed at some point: bytes in the store, or a remote address. */
export interface CoverSnapshot {
  /** Content key in the cover store, when the bytes are kept locally. */
  key?: string;
  /** Remote address, only for a picture that came from the network. */
  remoteUrl?: string;
  source?: 'local' | 'online';
}

export interface Track {
  id: string;
  indexLabel: string;
  title: string;
  artist: string;
  album: string;
  /** `TPE2`/`ALBUMARTIST`: the artist the whole record belongs to, if tagged. */
  albumArtist?: string;
  /** Number of the track on its disc, from the file's tags; absent when it had none. */
  trackNo?: number;
  duration: number; // seconds
  /** Duration is the placeholder the probe falls back to: the file was unreadable. */
  durationEstimated?: boolean;
  format: string;
  sampleRate: string;
  bitDepth: string;
  /** Native rate in Hz when the source's header was read (imported files only). */
  sourceSampleRate?: number;
  genre: string;
  notes: string;
  coverUrl?: string;
  coverSource?: 'local' | 'online';
  /** Content key of the art the library keeps for this track. */
  localCoverKey?: string;
  /** Content key of the picture the file itself carries, once it was read. */
  artKey?: string;
  /** The picture this row showed before its last change, so it can go back. */
  coverUndo?: CoverSnapshot;
  /**
   * Who picked the current picture: the app on its own, or the listener
   * asking for another one. Only the app's own guesses are corrected later.
   */
  coverOrigin?: 'auto' | 'user';
  /** The file was compared and had no better picture, so it is not read again. */
  coverChecked?: boolean;
  lyrics?: string;
  syncedLyrics?: string;
  lyricsSource?: 'offline' | 'online';
  /** Relative path of the `.lrc` sidecar that supplied the current lyrics. */
  lyricsSidecarPath?: string;
  /** Signature of that sidecar when its text was last read. */
  lyricsSidecarSignature?: string;
  sourceType: 'synth' | 'file';
  objectUrl?: string;
  synthPreset?: SynthPreset;
  loudnessLufs?: number;
  peakDb?: number;
  /** How many times this track actually started playing. */
  playCount?: number;
  /** Epoch ms of that last start, so the library can sort by recency of play. */
  lastPlayedAt?: number;
  fileSignature?: string;
  sourceFolderId?: string;
  /** Path relative to the linked folder root, used to relink after a reload. */
  relativePath?: string;
  /** Name of the imported file, so the library can be searched by it. */
  fileName?: string;
  /** The last rescan did not find this file in its linked folder anymore. */
  sourceMissing?: boolean;
  /**
   * Android SAF: the document id inside the granted tree. With it the file is
   * read from the provider when it is needed instead of being copied into the
   * library, which is what makes a real music folder fit.
   */
  nativeDocumentId?: string;
  /**
   * Scan phase of a SAF track: 0 = listed, tags still pending; 1 = metadata
   * read. Rows left at 0 are the queue the next scan drains.
   */
  tagStatus?: 0 | 1;
  /** Epoch ms of the scan pass that last saw this file in its folder. */
  lastSeenAt?: number;
}

export interface EqPreset {
  id: string;
  name: string;
  gains: number[]; // 10 bands in dB (-12 to +12)
}

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface RecentPlaybackEntry {
  trackId: string;
  playedAt: number;
  resumeAt: number;
  playlistId?: string;
}
