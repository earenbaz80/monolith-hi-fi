import { EqPreset, Track } from '../types/audio';
import coverMonolithSessions from '../assets/images/cover_monolith_sessions_1795674602019.jpg';
import coverCyberAutumn from '../assets/images/cover_cyber_autumn_1795674602658.jpg';
import coverNordicChassis from '../assets/images/cover_nordic_chassis_1795674602877.jpg';
import coverMechaAcoustics from '../assets/images/cover_mecha_acoustics_1795674603552.jpg';
import coverHardwareTest from '../assets/images/cover_hardware_test_1795674604091.jpg';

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

export const DEFAULT_TRACKS: Track[] = [
  {
    id: 'trk-01',
    indexLabel: '01',
    title: 'PLAY MUSIC',
    artist: 'BY NAME RAJ',
    album: 'MONOLITH SESSIONS',
    duration: 214,
    format: 'FLAC',
    sampleRate: '96 kHz',
    bitDepth: '24-bit',
    genre: 'Ambient Techno',
    notes:
      'Mastered for balanced armature IEMs. Deep sub-harmonic pulse at 48Hz with wide stereo pad dispersion and zero dynamic compression.',
    coverUrl: coverMonolithSessions,
    coverSource: 'local',
    lyricsSource: 'offline',
    syncedLyrics: `[00:00.00]Señal pura en la cámara negra
[00:08.50]Cuarenta y ocho hercios bajo la piel
[00:17.20]Aluminio frío, pulso digital
[00:26.00]Cada frecuencia encuentra su lugar
[00:35.40]Sin compresión, sin ruido de fondo
[00:44.80]Solo el latido exacto del oscilador
[00:54.00]Cruza el silencio de la arquitectura
[01:04.20]Enciende el naranja sobre el cristal
[01:15.00]Monolith Sessions — frecuencia abierta
[01:26.40]Eco analógico en diez bandas claras
[01:38.00]Respira el subgrave en el vacío
[01:50.50]Sube la ganancia, mantén la calma
[02:04.00]Hasta que caiga el último compás`,
    lyrics: `Señal pura en la cámara negra
Cuarenta y ocho hercios bajo la piel
Aluminio frío, pulso digital
Cada frecuencia encuentra su lugar

Sin compresión, sin ruido de fondo
Solo el latido exacto del oscilador
Cruza el silencio de la arquitectura
Enciende el naranja sobre el cristal

Monolith Sessions — frecuencia abierta
Eco analógico en diez bandas claras
Respira el subgrave en el vacío
Sube la ganancia, mantén la calma
Hasta que caiga el último compás`,
    sourceType: 'synth',
    loudnessLufs: -15.2,
    peakDb: -2.4,
    synthPreset: {
      rootMidi: 45, // A2
      scaleIntervals: [0, 2, 3, 7, 10, 12, 14, 15],
      bpm: 92,
      padWaveform: 'sawtooth',
      arpWaveform: 'triangle',
      cutoffHz: 1150,
      chords: [
        [0, 7, 10, 14],
        [-2, 5, 9, 12],
        [-4, 3, 7, 10],
        [-5, 2, 7, 12],
      ],
    },
  },
  {
    id: 'trk-02',
    indexLabel: '02',
    title: 'TOKYO OVERCAST',
    artist: 'KENJI SATO',
    album: 'CYBER AUTUMN',
    duration: 248,
    format: 'DSD',
    sampleRate: '192 kHz',
    bitDepth: '24-bit',
    genre: 'IDM / Minimal',
    notes:
      'Recorded through discrete Class-A preamps. Crisp transient plucks layered over warm analog tape saturation and low-noise floor.',
    coverUrl: coverCyberAutumn,
    sourceType: 'synth',
    loudnessLufs: -17.6,
    peakDb: -4.2,
    synthPreset: {
      rootMidi: 48, // C3
      scaleIntervals: [0, 3, 5, 7, 10, 12, 15, 19],
      bpm: 108,
      padWaveform: 'triangle',
      arpWaveform: 'sine',
      cutoffHz: 1650,
      chords: [
        [0, 3, 7, 10],
        [-4, 0, 3, 7],
        [5, 8, 12, 15],
        [-2, 2, 5, 10],
      ],
    },
  },
  {
    id: 'trk-03',
    indexLabel: '03',
    title: 'SUB-ZERO TELEMETRY',
    artist: 'VERA KORHONEN',
    album: 'NORDIC CHASSIS',
    duration: 196,
    format: 'WAV',
    sampleRate: '96 kHz',
    bitDepth: '32-bit',
    genre: 'Deep Dub',
    notes:
      'Precision spatial imaging with phase-coherent sub-bass foundation. Ideal reference track for testing 31Hz–125Hz low-end extension.',
    coverUrl: coverNordicChassis,
    sourceType: 'synth',
    loudnessLufs: -16.8,
    peakDb: -3.5,
    synthPreset: {
      rootMidi: 41, // F2
      scaleIntervals: [0, 2, 3, 7, 8, 12, 14, 15],
      bpm: 84,
      padWaveform: 'sawtooth',
      arpWaveform: 'sine',
      cutoffHz: 880,
      chords: [
        [0, 7, 12, 15],
        [-4, 3, 7, 12],
        [-5, 2, 7, 10],
        [-7, 0, 5, 8],
      ],
    },
  },
  {
    id: 'trk-04',
    indexLabel: '04',
    title: 'ANODIZED HORIZON',
    artist: 'SOLIS LABS',
    album: 'MECHA ACOUSTICS',
    duration: 265,
    format: 'FLAC',
    sampleRate: '192 kHz',
    bitDepth: '24-bit',
    genre: 'Modular Synth',
    notes:
      'Pure harmonic synthesis with stepped filter sweeps and silky high-frequency shimmer extending cleanly above 16kHz.',
    coverUrl: coverMechaAcoustics,
    sourceType: 'synth',
    loudnessLufs: -14.4,
    peakDb: -1.8,
    synthPreset: {
      rootMidi: 50, // D3
      scaleIntervals: [0, 2, 4, 7, 9, 12, 14, 16],
      bpm: 116,
      padWaveform: 'triangle',
      arpWaveform: 'triangle',
      cutoffHz: 1950,
      chords: [
        [0, 4, 7, 11],
        [-3, 0, 4, 9],
        [-5, -1, 2, 7],
        [2, 5, 9, 12],
      ],
    },
  },
  {
    id: 'trk-05',
    indexLabel: '05',
    title: 'SIGNAL ORANGE',
    artist: 'MONOLITH UNIT',
    album: 'HARDWARE TEST',
    duration: 184,
    format: 'ALAC',
    sampleRate: '48 kHz',
    bitDepth: '24-bit',
    genre: 'Electro Acoustic',
    notes:
      'Tight rhythmic pulse calibrated for portable DAC amplifiers. High crest factor preserves dynamic snap across all gain stages.',
    coverUrl: coverHardwareTest,
    sourceType: 'synth',
    loudnessLufs: -11.9,
    peakDb: -0.9,
    synthPreset: {
      rootMidi: 43, // G2
      scaleIntervals: [0, 3, 5, 7, 10, 12, 14, 17],
      bpm: 124,
      padWaveform: 'sawtooth',
      arpWaveform: 'square',
      cutoffHz: 1400,
      chords: [
        [0, 5, 7, 10],
        [-2, 3, 7, 10],
        [-5, 0, 3, 7],
        [3, 7, 10, 14],
      ],
    },
  },
];
