import { EqPreset, Track } from '../types/audio';
import { buildDemoTracks } from './demoTracks';

export const EQ_BANDS = [
  { freq: 31, label: '31' },
  { freq: 62, label: '62' },
  { freq: 125, label: '125' },
  { freq: 250, label: '250' },
  { freq: 500, label: '500' },
  { freq: 1000, label: '1K' },
  { freq: 2000, label: '2K' },
  { freq: 4000, label: '4K' },
  { freq: 8000, label: '8K' },
  { freq: 16000, label: '16K' },
];

export const EQ_PRESETS: EqPreset[] = [
  {
    id: 'flat',
    name: 'Reference',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: 'hifi',
    name: 'Hi-Fi Harman',
    gains: [3.5, 2.5, 1.0, -0.5, -1.0, 0.5, 2.0, 3.0, 3.5, 2.5],
  },
  {
    id: 'sub',
    name: 'Sub-Bass',
    gains: [6.0, 5.0, 3.5, 1.5, 0, -0.5, 0, 1.0, 1.5, 1.0],
  },
  {
    id: 'vocal',
    name: 'Vocal Clarity',
    gains: [-2.0, -1.5, -0.5, 1.5, 3.0, 4.0, 3.5, 2.5, 1.5, 0.5],
  },
  {
    id: 'analog',
    name: 'Warm Analog',
    gains: [3.0, 2.5, 2.0, 1.5, 0.5, 0, -1.0, -1.5, -2.0, -2.5],
  },
];

/**
 * What the deck holds before any music exists: no id, no title, nothing to
 * play. The player treats it as an empty slot instead of crashing on a missing
 * first track.
 */
export const EMPTY_TRACK: Track = {
  id: '',
  indexLabel: '--',
  title: '',
  artist: '',
  album: '',
  duration: 0,
  format: '',
  sampleRate: '',
  bitDepth: '',
  genre: '',
  notes: '',
  sourceType: 'file',
};

/** The sample library is a development aid: release builds start empty. */
export const DEFAULT_TRACKS: Track[] = import.meta.env.DEV ? buildDemoTracks() : [];
