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

export interface Track {
  id: string;
  indexLabel: string;
  title: string;
  artist: string;
  album: string;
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
