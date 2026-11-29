import { Track } from '../types/audio';

/**
 * Covers drawn in code: a demo build shows five sample tracks, and shipping
 * photographs for them would put megabytes of artwork in the app for music
 * nobody plays.
 */
function demoCover(from: string, to: string, label: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    `</linearGradient></defs><rect width="600" height="600" fill="url(#g)"/>` +
    `<text x="300" y="300" font-family="monospace" font-size="30" fill="rgba(255,255,255,0.85)" text-anchor="middle">${label}</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Sample library for development builds: five synthetic tracks so the deck has
 * something to show before a folder is linked. A release build ships an empty
 * library, because the music comes from the folder the user picks.
 *
 * It is a function on purpose: an eager array would keep these calls (and the
 * covers they build) in the bundle even when nothing asks for them.
 */
export function buildDemoTracks(): Track[] {
  return [
    {
      id: 'trk-01',
      indexLabel: '01',
      title: 'PLAY MUSIC',
      artist: 'BY NAME RAJ',
      album: 'MONOLITH SESSIONS',
      duration: 214,
      format: 'SYNTH',
      sampleRate: 'DSP',
      bitDepth: '32-bit',
      genre: 'Ambient Techno',
      notes:
        'Mastered for balanced armature IEMs. Deep sub-harmonic pulse at 48Hz with wide stereo pad dispersion and zero dynamic compression.',
      coverUrl: demoCover('#0b1e1a', '#2f6f5e', 'MONOLITH'),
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
      format: 'SYNTH',
      sampleRate: 'DSP',
      bitDepth: '32-bit',
      genre: 'IDM / Minimal',
      notes:
        'Recorded through discrete Class-A preamps. Crisp transient plucks layered over warm analog tape saturation and low-noise floor.',
      coverUrl: demoCover('#1b1035', '#7b2ff7', 'CYBER AUTUMN'),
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
      format: 'SYNTH',
      sampleRate: 'DSP',
      bitDepth: '32-bit',
      genre: 'Deep Dub',
      notes:
        'Precision spatial imaging with phase-coherent sub-bass foundation. Ideal reference track for testing 31Hz–125Hz low-end extension.',
      coverUrl: demoCover('#0d1b2a', '#415a77', 'NORDIC CHASSIS'),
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
      format: 'SYNTH',
      sampleRate: 'DSP',
      bitDepth: '32-bit',
      genre: 'Modular Synth',
      notes:
        'Pure harmonic synthesis with stepped filter sweeps and silky high-frequency shimmer extending cleanly above 16kHz.',
      coverUrl: demoCover('#231a10', '#b08968', 'MECHA'),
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
      format: 'SYNTH',
      sampleRate: 'DSP',
      bitDepth: '32-bit',
      genre: 'Electro Acoustic',
      notes:
        'Tight rhythmic pulse calibrated for portable DAC amplifiers. High crest factor preserves dynamic snap across all gain stages.',
      coverUrl: demoCover('#111111', '#8d99ae', 'HARDWARE TEST'),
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
}
