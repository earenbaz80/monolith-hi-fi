import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MoonStar, Pause, Play } from 'lucide-react';
import { GainMode, Track } from '../types/audio';
import { useDeepOled } from '../context/DeepOledContext';
import { useI18n } from '../context/LanguageContext';
import { CanvasBox, fitCanvas, paintWhenLaid, watchCanvasSize } from '../utils/canvasSurface';
import { themeSignal, themeSignalAlpha } from '../utils/theme';
import { AmbientGlow } from './AmbientGlow';

interface SpectrumConsoleProps {
  track: Track;
  isPlaying: boolean;
  gainMode: GainMode;
  pureDirect: boolean;
  analogWarmth: boolean;
  autoGain: boolean;
  autoGainTrimDb: number;
  perceivedLufs: number;
  actualSampleRate: number;
  getSpectrumData: () => Uint8Array;
  getWaveformData: () => Uint8Array;
  onToggleAutoGain: () => void;
}

type WaterfallPalette = 'amber' | 'phosphor';

/** Sample styles for the top display: the flat trace, or the wireframe ridge. */
type SpectrumDisplay = 'vector' | 'mesh';

function interpolateStops(
  t: number,
  stops: Array<{ at: number; rgb: [number, number, number] }>
): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped >= a.at && clamped <= b.at) {
      const local = (clamped - a.at) / Math.max(0.0001, b.at - a.at);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * local),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * local),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * local),
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}

function buildColorLut(palette: WaterfallPalette): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4);
  const stops: Array<{ at: number; rgb: [number, number, number] }> =
    palette === 'amber'
      ? [
          { at: 0.0, rgb: [7, 8, 11] },
          { at: 0.16, rgb: [24, 15, 22] },
          { at: 0.38, rgb: [92, 24, 8] },
          { at: 0.62, rgb: [204, 56, 0] },
          { at: 0.82, rgb: [255, 92, 18] },
          { at: 0.94, rgb: [255, 174, 66] },
          { at: 1.0, rgb: [255, 244, 214] },
        ]
      : [
          { at: 0.0, rgb: [6, 9, 10] },
          { at: 0.18, rgb: [12, 32, 28] },
          { at: 0.42, rgb: [18, 94, 62] },
          { at: 0.68, rgb: [56, 194, 112] },
          { at: 0.86, rgb: [186, 240, 110] },
          { at: 1.0, rgb: [255, 248, 210] },
        ];

  for (let i = 0; i < 256; i++) {
    const [r, g, b] = interpolateStops(i / 255, stops);
    const idx = i * 4;
    lut[idx] = r;
    lut[idx + 1] = g;
    lut[idx + 2] = b;
    lut[idx + 3] = 255;
  }
  return lut;
}

const FREQ_TICKS = [
  { hz: 30, label: '30Hz' },
  { hz: 125, label: '125Hz' },
  { hz: 500, label: '500Hz' },
  { hz: 2000, label: '2kHz' },
  { hz: 8000, label: '8kHz' },
  { hz: 16000, label: '16kHz' },
];

interface SpectrumFrame {
  freq: Uint8Array;
  width: number;
  height: number;
  playing: boolean;
  deepOled: boolean;
}

interface VectorFrame extends SpectrumFrame {
  wave: Uint8Array;
}

/** Points of the MESH ridge across the canvas. */
const MESH_POINTS = 48;

/**
 * Ridge heights for one frame. The gamma keeps the bass from turning the left
 * third into a solid wall that hides every layer. Computed once and shared by
 * the sheets, the wireframe and the facets instead of three times per point.
 */
function meshHeights({ freq, playing }: SpectrumFrame): Float32Array {
  const heights = new Float32Array(MESH_POINTS + 1);
  for (let i = 0; i <= MESH_POINTS; i++) {
    const bin = Math.min(freq.length - 1, Math.floor(Math.pow(i / MESH_POINTS, 1.7) * 90));
    const raw = playing ? freq[bin] / 255 : 0.03;
    heights[i] = Math.pow(Math.min(1, raw), 1.55);
  }
  return heights;
}

/** MESH: the spectrum repeated as translucent sheets in perspective. */
function drawSpectrumMesh(ctx: CanvasRenderingContext2D, frame: SpectrumFrame): void {
  const { width: w, height: h, deepOled } = frame;
  const layers = deepOled ? 3 : 4;
  const stepY = deepOled ? 10 : 13;
  const frontBase = h - 5;
  const amp = h * 0.62;
  const heights = meshHeights(frame);
  const xAt = (i: number) => (i / MESH_POINTS) * w;
  const yAt = (i: number, k: number) => frontBase - k * stepY - heights[i] * amp * (1 - k * 0.14);

  // Sheets first, so no stroke is ever buried under a later fill.
  for (let k = layers; k >= 0; k--) {
    const baseY = frontBase - k * stepY;
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    for (let i = 0; i <= MESH_POINTS; i++) ctx.lineTo(xAt(i), yAt(i, k));
    ctx.lineTo(w, baseY);
    ctx.closePath();
    // Only a whisper of ink under each crest: at 0.2 the front sheet flooded
    // the whole stack and the five layers read as one solid block.
    ctx.fillStyle = themeSignalAlpha(k === 0 ? (deepOled ? 0.02 : 0.04) : 0.022);
    ctx.fill();
  }

  // Then the wireframe, back to front.
  for (let k = layers; k >= 0; k--) {
    const isFront = k === 0;
    ctx.beginPath();
    for (let i = 0; i <= MESH_POINTS; i++) {
      if (i === 0) ctx.moveTo(xAt(i), yAt(i, k));
      else ctx.lineTo(xAt(i), yAt(i, k));
    }
    // A real ladder of depth: at 0.18 the back crests read as dust above the
    // front one, so the stack looked like a single line with a halo.
    ctx.strokeStyle = isFront ? themeSignal() : themeSignalAlpha(0.26 + (layers - k) * 0.1);
    ctx.lineWidth = isFront ? (deepOled ? 1.5 : 2) : 1;
    if (isFront && !deepOled) {
      // A hot leading edge, not a bloom: 14px of blur over a 112px strip ate
      // the layers behind it and turned the ridge into a haze.
      ctx.shadowColor = themeSignalAlpha(0.28);
      ctx.shadowBlur = 9;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Sparse facets: every sixth point wires two layers, which keeps the grid
  // readable without turning the floor into a hatch.
  ctx.strokeStyle = themeSignalAlpha(0.12);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = layers; k > 0; k--) {
    for (let i = 0; i <= MESH_POINTS; i += 6) {
      ctx.moveTo(xAt(i), yAt(i, k));
      ctx.lineTo(xAt(i), yAt(i, k - 1));
    }
  }
  ctx.stroke();
}

/** VECTOR: flat trace, the FFT bars behind the live oscilloscope line. */
function drawSpectrumVector(ctx: CanvasRenderingContext2D, frame: VectorFrame): void {
  const { freq, wave, width: w, height: h, playing, deepOled } = frame;

  // Subtle reference grid
  ctx.strokeStyle = deepOled ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  // Background FFT bars (omitted in Deep OLED to reduce pixel power)
  if (!deepOled) {
    const bars = 48;
    const barWidth = w / bars;
    const hotBar = themeSignalAlpha(0.35);
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(freq.length - 1, Math.floor((i / bars) * 90));
      const val = playing ? freq[idx] / 255 : 0.03;
      const barHeight = val * (h * 0.72);
      ctx.fillStyle = val > 0.7 ? hotBar : 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(i * barWidth + 1, h - barHeight, Math.max(1, barWidth - 2), barHeight);
    }
  }

  // Live Oscilloscope trace
  ctx.beginPath();
  ctx.strokeStyle = deepOled && !playing ? themeSignalAlpha(0.45) : themeSignal();
  ctx.lineWidth = deepOled ? 1.5 : 2;
  const slice = w / wave.length;
  for (let i = 0; i < wave.length; i++) {
    const v = playing ? wave[i] / 128.0 : 1.0;
    const y = (v * h) / 2;
    if (i === 0) ctx.moveTo(0, y);
    else ctx.lineTo(i * slice, y);
  }
  ctx.stroke();
}


export const SpectrumConsole: React.FC<SpectrumConsoleProps> = ({
  track,
  isPlaying,
  gainMode,
  pureDirect,
  analogWarmth,
  autoGain,
  autoGainTrimDb,
  perceivedLufs,
  actualSampleRate,
  getSpectrumData,
  getWaveformData,
  onToggleAutoGain,
}) => {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallBufferRef = useRef<HTMLCanvasElement | null>(null);
  const peakHzRef = useRef<HTMLSpanElement | null>(null);

  const [palette, setPalette] = useState<WaterfallPalette>('amber');
  const [display, setDisplay] = useState<SpectrumDisplay>('vector');
  const [isFrozen, setIsFrozen] = useState<boolean>(false);
  const {
    active: deepOledActive,
    preference: deepOledPreference,
    reason: deepOledReason,
    cyclePreference: cycleDeepOled,
  } = useDeepOled();
  const { t } = useI18n();
  const lastWaveDrawRef = useRef<number>(0);
  const lastWaterfallDrawRef = useRef<number>(0);

  const colorLut = useMemo(() => buildColorLut(palette), [palette]);

  // Oscilloscope + FFT live canvas (throttled to ~5 FPS or 0 FPS idle in Deep OLED Mode)
  useEffect(() => {
    let rafId = 0;
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Measuring is its own step: the observer and the window resize put the
    // bitmap right without the loop taking part, and the loop only asks for
    // frames.
    const measure = () => fitCanvas(canvas, deepOledActive ? 1 : window.devicePixelRatio || 1);

    const paint = (box: CanvasBox) => {
      const { width: w, height: h, dpr } = box;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const freq = getSpectrumData();
      if (display === 'mesh') {
        drawSpectrumMesh(ctx, {
          freq,
          width: w,
          height: h,
          playing: isPlaying,
          deepOled: deepOledActive,
        });
      } else {
        drawSpectrumVector(ctx, {
          freq,
          wave: getWaveformData(),
          width: w,
          height: h,
          playing: isPlaying,
          deepOled: deepOledActive,
        });
      }

      ctx.restore();
    };

    const repaint = () => {
      const box = measure();
      if (!box) return;
      paint(box);
    };

    const draw = (now: number) => {
      if (deepOledActive && isPlaying && now - lastWaveDrawRef.current < 200) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }
      lastWaveDrawRef.current = now;
      repaint();
      // Static frame while paused: stop the loop (restarted by the isPlaying dependency).
      if (!isPlaying) {
        return;
      }
      rafId = window.requestAnimationFrame(draw);
    };

    const stopWatchingSize = watchCanvasSize(canvas, repaint);
    // First frame as soon as there is a box, without waiting for the loop.
    const stopFirstFrame = paintWhenLaid(measure, paint);
    lastWaveDrawRef.current = 0;
    rafId = window.requestAnimationFrame(draw);
    return () => {
      stopFirstFrame();
      window.cancelAnimationFrame(rafId);
      stopWatchingSize();
    };
  }, [deepOledActive, display, getSpectrumData, getWaveformData, isPlaying]);

  // Waterfall Spectrogram live canvas (cascading top -> bottom with logarithmic frequency mapping)
  useEffect(() => {
    const displayCanvas = waterfallCanvasRef.current;
    if (!displayCanvas) return;
    const displayCtx = displayCanvas.getContext('2d');
    if (!displayCtx) return;

    const BUF_W = 320;
    const BUF_H = 144;
    const ROW_STEP = 2;

    if (!waterfallBufferRef.current) {
      const offscreen = document.createElement('canvas');
      offscreen.width = BUF_W;
      offscreen.height = BUF_H;
      const octx = offscreen.getContext('2d');
      if (octx) {
        octx.fillStyle = '#07080B';
        octx.fillRect(0, 0, BUF_W, BUF_H);
      }
      waterfallBufferRef.current = offscreen;
    }

    const buffer = waterfallBufferRef.current;
    const bctx = buffer.getContext('2d');
    if (!bctx) return;

    const rowImg = bctx.createImageData(BUF_W, ROW_STEP);
    const minHz = 28;
    const maxHz = Math.min(18000, actualSampleRate / 2);
    const logMin = Math.log10(minHz);
    const logMax = Math.log10(maxHz);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let frameCounter = 0;

    // Same split as the oscilloscope: the box is measured and the bitmap set
    // before any of the row work, so a resize lands immediately instead of
    // waiting behind a full repaint.
    const measure = () => fitCanvas(displayCanvas, deepOledActive ? 1 : window.devicePixelRatio || 1);

    const paintWaterfall = (advance: boolean) => {
      const box = measure();
      if (!box) return;
      const { width: w, height: h, dpr } = box;

      frameCounter++;
      const freq = getSpectrumData();
      const nyquist = actualSampleRate / 2;
      const binCount = freq.length;

      // Update peak frequency readout smoothly
      if (peakHzRef.current) {
        if (!isPlaying) {
          peakHzRef.current.textContent = t.spec.idle;
        } else {
          let maxVal = 0;
          let maxBin = 0;
          for (let i = 1; i < binCount; i++) {
            if (freq[i] > maxVal) {
              maxVal = freq[i];
              maxBin = i;
            }
          }
          const peakFreq = Math.round((maxBin / Math.max(1, binCount)) * nyquist);
          peakHzRef.current.textContent =
            maxVal > 8
              ? peakFreq >= 1000
                ? `${(peakFreq / 1000).toFixed(1)} kHz`
                : `${peakFreq} Hz`
              : '< 30 Hz';
        }
      }

      const shouldAdvance = advance && !isFrozen && (!reducedMotion || frameCounter % 6 === 0);

      if (shouldAdvance) {
        // Shift existing waterfall history downward by ROW_STEP pixels
        bctx.drawImage(buffer, 0, 0, BUF_W, BUF_H - ROW_STEP, 0, ROW_STEP, BUF_W, BUF_H - ROW_STEP);

        // Paint newest spectral density row at y = 0
        for (let x = 0; x < BUF_W; x++) {
          const normX = x / (BUF_W - 1);
          const hz = Math.pow(10, logMin + normX * (logMax - logMin));
          const exactBin = (hz / nyquist) * binCount;
          const b0 = Math.max(0, Math.min(binCount - 1, Math.floor(exactBin)));
          const b1 = Math.max(0, Math.min(binCount - 1, b0 + 1));
          const frac = exactBin - b0;

          let magnitude = 0;
          if (isPlaying) {
            const raw = freq[b0] * (1 - frac) + freq[b1] * frac;
            // Subtle perceptual curve boost so upper harmonics glow authentically like analog analyzers
            const norm = Math.pow(raw / 255, 0.82);
            magnitude = Math.min(255, Math.max(0, Math.round(norm * 255)));
          } else {
            // Very subtle analog thermal noise floor when idle
            magnitude = Math.random() < 0.08 ? 6 : 0;
          }

          const lutIdx = magnitude * 4;
          const r = colorLut[lutIdx];
          const g = colorLut[lutIdx + 1];
          const b = colorLut[lutIdx + 2];

          for (let row = 0; row < ROW_STEP; row++) {
            const p = (row * BUF_W + x) * 4;
            rowImg.data[p] = r;
            rowImg.data[p + 1] = g;
            rowImg.data[p + 2] = b;
            rowImg.data[p + 3] = 255;
          }
        }
        bctx.putImageData(rowImg, 0, 0);
      }

      // Draw the scaled buffer onto the visible canvas at its own box and ratio.
      displayCtx.save();
      displayCtx.scale(dpr, dpr);
      displayCtx.imageSmoothingEnabled = !deepOledActive;
      displayCtx.drawImage(buffer, 0, 0, w, h);

      if (!deepOledActive) {
        // Subtle CRT vertical frequency graticules
        displayCtx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        displayCtx.lineWidth = 1;
        for (const tick of FREQ_TICKS) {
          const tx = ((Math.log10(tick.hz) - logMin) / (logMax - logMin)) * w;
          if (tx > 6 && tx < w - 6) {
            displayCtx.beginPath();
            displayCtx.moveTo(Math.round(tx) + 0.5, 0);
            displayCtx.lineTo(Math.round(tx) + 0.5, h);
            displayCtx.stroke();
          }
        }

        // Top glowing scanline highlight along newest spectral frame
        displayCtx.fillStyle =
          palette === 'amber' ? 'rgba(255, 130, 60, 0.22)' : 'rgba(130, 245, 165, 0.2)';
        displayCtx.fillRect(0, 0, w, 1.5);
      }

      displayCtx.restore();
    };

    const renderWaterfall = (now: number) => {
      if (deepOledActive && isPlaying && now - lastWaterfallDrawRef.current < 330) {
        rafId = window.requestAnimationFrame(renderWaterfall);
        return;
      }
      lastWaterfallDrawRef.current = now;
      paintWaterfall(true);
      // Static frame while paused: stop the loop (restarted by the isPlaying dependency).
      if (!isPlaying) {
        return;
      }
      rafId = window.requestAnimationFrame(renderWaterfall);
    };

    // A resize repaints the history at the new size without advancing it.
    const handleResize = () => paintWaterfall(false);
    const stopWatchingSize = watchCanvasSize(displayCanvas, handleResize);
    // Same as the oscilloscope: a repaint once the box exists, without advancing
    // the history.
    const stopFirstFrame = paintWhenLaid(measure, () => paintWaterfall(false));
    lastWaterfallDrawRef.current = 0;
    paintWaterfall(true);
    rafId = window.requestAnimationFrame(renderWaterfall);
    return () => {
      stopFirstFrame();
      window.cancelAnimationFrame(rafId);
      stopWatchingSize();
    };
  }, [actualSampleRate, colorLut, deepOledActive, getSpectrumData, isFrozen, isPlaying, palette, t.spec.idle]);

  const deepOledReasonText =
    deepOledReason === 'battery'
      ? t.oled.deepOledBattery
      : deepOledReason === 'idle'
        ? t.oled.deepOledIdle
        : deepOledReason === 'hidden'
          ? t.oled.deepOledHidden
          : deepOledReason === 'manual'
            ? t.oled.deepOledManual
            : null;

  const deepOledTitle =
    deepOledPreference === 'on'
      ? t.oled.deepOledOn
      : deepOledPreference === 'off'
        ? t.oled.deepOledOff
        : t.oled.deepOledAuto;

  return (
    <div className="flex flex-col h-full justify-between gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-black/10 dark:border-white/10">
        <div>
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-[#111317] dark:text-[#F3F4F6]">
            {t.spec.title}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {t.spec.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {cycleDeepOled && (
            <button
              type="button"
              onClick={cycleDeepOled}
              title={deepOledTitle}
              aria-label={deepOledTitle}
              aria-pressed={deepOledActive}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap tabular-nums ${
                deepOledActive
                  ? 'bg-black text-[var(--signal)] border border-[var(--signal)]/60'
                  : deepOledPreference === 'off'
                    ? 'bg-[#E3E6EC] dark:bg-[#262A34] text-neutral-500 dark:text-neutral-400'
                    : 'bg-[#E3E6EC] dark:bg-[#262A34] text-[#111317] dark:text-[#F3F4F6] hover:bg-[#D5D9E2] dark:hover:bg-[#323744]'
              }`}
            >
              <MoonStar className={`w-3.5 h-3.5 shrink-0 ${deepOledActive ? 'text-[var(--signal)]' : ''}`} />
              <span>{t.spec.deepOledLabel}</span>
              <span className="font-mono text-[10px] opacity-85">
                {deepOledActive
                  ? deepOledReasonText ?? (isPlaying ? t.spec.deepOledActiveFps : t.spec.deepOledStandby)
                  : deepOledPreference.toUpperCase()}
              </span>
            </button>
          )}

          <div className="relative">
            <AmbientGlow
              active={autoGain}
              pulse={autoGain && isPlaying}
              intensity="subtle"
              className="rounded-xl"
            />
            <button
              type="button"
              onClick={onToggleAutoGain}
              aria-pressed={autoGain}
              className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap tabular-nums ${
                autoGain
                  ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)]'
                  : 'bg-[#E3E6EC] dark:bg-[#262A34] text-[#111317] dark:text-[#F3F4F6] hover:bg-[#D5D9E2] dark:hover:bg-[#323744]'
              }`}
            >
              <span>{t.spec.autoGain}</span>
              <span className={`font-mono text-[11px] ${autoGain ? 'text-[var(--signal)] dark:text-white' : 'opacity-65'}`}>
                {autoGain ? `${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)} dB` : t.spec.off}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Live OLED Waveform & Spectrum Canvas */}
      <div dir="ltr" className="relative">
        <AmbientGlow
          active={isPlaying}
          pulse
          intensity="medium"
          tone="orange"
          className="rounded-2xl"
        />
        <div
          data-crt
          className={`relative z-10 rounded-2xl p-3.5 transition-colors ${
            deepOledActive ? 'bg-black border border-white/10' : 'bg-[#090A0C] shadow-inner'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 font-mono text-[10px] text-neutral-400">
            <span>{t.spec.oscTitle}</span>

            {/* Sample style: same live data, two instruments. */}
            <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-white/[0.04] border border-white/10">
              {(['vector', 'mesh'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDisplay(mode)}
                  aria-pressed={display === mode}
                  className={`px-1.5 py-0.5 rounded font-mono text-[9px] tracking-wider transition-colors cursor-pointer ${
                    display === mode
                      ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {mode.toUpperCase()}
                </button>
              ))}
            </div>

            <span className="text-[var(--signal)] tabular-nums">
              {deepOledActive
                ? isPlaying
                  ? t.spec.deepOledActiveFps
                  : t.spec.deepOledStandby
                : `${Math.round(actualSampleRate / 1000)} kHz FLOAT32`}
            </span>
          </div>
          <canvas ref={waveCanvasRef} className="w-full h-28 block rounded-lg" />
        </div>
      </div>

      {/* Analog-Style Waterfall Spectrogram */}
      <div dir="ltr" className="relative">
        <AmbientGlow
          active={isPlaying && !isFrozen}
          pulse
          intensity="medium"
          tone={palette === 'phosphor' ? 'emerald' : 'orange'}
          className="rounded-2xl"
        />
        <div
          className={`relative z-10 rounded-2xl p-3.5 border border-white/5 transition-colors ${
            deepOledActive ? 'bg-black' : 'bg-[#090A0C] shadow-inner'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 font-mono text-[10px] text-neutral-400">
              <span>{t.spec.waterfallTitle}</span>
              <span aria-hidden="true">·</span>
              <span ref={peakHzRef} className="text-[var(--signal)] tabular-nums font-medium">
                {isPlaying ? '...' : t.spec.idle}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex items-center p-0.5 rounded-lg bg-[#15171E] border border-white/10">
                <div className="relative">
                  <AmbientGlow
                    active={palette === 'amber'}
                    intensity="subtle"
                    tone="orange"
                    className="rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setPalette('amber')}
                    className={`relative z-10 px-2 py-1 rounded-md font-mono text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
                      palette === 'amber'
                        ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {t.spec.amberPalette}
                  </button>
                </div>
                <div className="relative">
                  <AmbientGlow
                    active={palette === 'phosphor'}
                    intensity="subtle"
                    tone="emerald"
                    className="rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setPalette('phosphor')}
                    className={`relative z-10 px-2 py-1 rounded-md font-mono text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
                      palette === 'phosphor'
                        ? 'bg-emerald-600 text-white'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {t.spec.phosphorPalette}
                  </button>
                </div>
              </div>

              <div className="relative">
                <AmbientGlow
                  active={isFrozen}
                  pulse={isFrozen}
                  intensity="subtle"
                  tone="orange"
                  className="rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setIsFrozen((f) => !f)}
                  aria-pressed={isFrozen}
                  title={isFrozen ? t.spec.resumeTitle : t.spec.freezeTitle}
                  className={`relative z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-mono text-[10px] border transition-colors cursor-pointer whitespace-nowrap ${
                    isFrozen
                      ? 'bg-[var(--signal)]/20 border-[var(--signal)] text-[var(--signal)]'
                      : 'bg-[#15171E] border-white/10 text-neutral-300 hover:text-white'
                  }`}
                >
                  {isFrozen ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                  <span>{isFrozen ? t.spec.resume : t.spec.freeze}</span>
                </button>
              </div>
            </div>
          </div>

        <div data-crt-tint className="flex items-stretch gap-2">
          <div className="flex-1 min-w-0">
            <canvas
              ref={waterfallCanvasRef}
              className={`w-full h-36 block rounded-lg border border-white/10 ${
                deepOledActive ? 'bg-black' : 'bg-[#07080B]'
              }`}
            />
            <div className="relative h-3.5 mt-1.5 font-mono text-[9px] text-neutral-500 tabular-nums">
              {FREQ_TICKS.map((tick, idx) => {
                const logMin = Math.log10(28);
                const logMax = Math.log10(Math.min(18000, actualSampleRate / 2));
                const pct = Math.max(
                  0,
                  Math.min(100, ((Math.log10(tick.hz) - logMin) / (logMax - logMin)) * 100)
                );
                const transform =
                  idx === 0
                    ? 'translateX(0%)'
                    : idx === FREQ_TICKS.length - 1
                      ? 'translateX(-100%)'
                      : 'translateX(-50%)';
                return (
                  <span
                    key={tick.hz}
                    className="absolute top-0 whitespace-nowrap"
                    style={{ left: `${pct}%`, transform }}
                  >
                    {tick.label}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Analog dB Intensity Color Bar Legend */}
          <div className="flex flex-col items-center justify-between py-0.5 shrink-0 w-7">
            <span className="font-mono text-[8.5px] text-neutral-400 tabular-nums">0dB</span>
            <div
              aria-hidden="true"
              className="w-2.5 flex-1 my-1 rounded-full border border-white/15"
              style={{
                background:
                  palette === 'amber'
                    ? 'linear-gradient(to bottom, #FFF4D6 0%, #FFAE42 15%, var(--signal) 38%, #A32800 64%, #241016 85%, #07080B 100%)'
                    : 'linear-gradient(to bottom, #FFF8D2 0%, #BAF06E 22%, #38C270 48%, #125E3E 72%, #0C201C 88%, #06090A 100%)',
              }}
            />
            <span className="font-mono text-[8.5px] text-neutral-500 tabular-nums">-72</span>
          </div>
        </div>
        </div>
      </div>

      {/* Real Signal Architecture Specs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#23262F] rounded-xl p-3 border border-black/5 dark:border-white/10">
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400">{t.spec.sourceCodec}</div>
          <div className="font-display text-xl font-bold text-[#111317] dark:text-[#F3F4F6] mt-0.5">
            {track.format}
          </div>
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5">
            {track.bitDepth} · {track.sampleRate}
          </div>
        </div>

        <div className="bg-white dark:bg-[#23262F] rounded-xl p-3 border border-black/5 dark:border-white/10">
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400">{t.spec.gainStage}</div>
          <div className="font-display text-xl font-bold text-[var(--signal-text)] mt-0.5 tabular-nums">
            {gainMode}
            {autoGain ? ` ${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)}` : ''}
          </div>
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5">
            {gainMode === 'LOW' ? '-3.7 dB' : gainMode === 'HIGH' ? '0.0 dB' : '+2.6 dB'}
            {' · '}
            {autoGain ? t.spec.agcActive : t.spec.agcOff}
          </div>
        </div>

        <div className="bg-white dark:bg-[#23262F] rounded-xl p-3 border border-black/5 dark:border-white/10">
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400">{t.spec.dspEngine}</div>
          <div className="font-display text-xl font-bold text-[#111317] dark:text-[#F3F4F6] mt-0.5">
            {pureDirect ? t.spec.direct : t.spec.tenBand}
          </div>
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 mt-0.5">
            {pureDirect
              ? t.spec.flatBypass
              : analogWarmth
                ? t.spec.warmthActive
                : t.spec.biquadActive}
          </div>
        </div>

        <div className="bg-white dark:bg-[#23262F] rounded-xl p-3 border border-black/5 dark:border-white/10">
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400">{t.spec.loudnessDac}</div>
          <div className="font-display text-xl font-bold text-[#111317] dark:text-[#F3F4F6] mt-0.5 tabular-nums">
            {perceivedLufs.toFixed(1)} LUFS
          </div>
          <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 mt-0.5 tabular-nums">
            {(actualSampleRate / 1000).toFixed(1)} kHz · {t.spec.limiter}
          </div>
        </div>
      </div>
    </div>
  );
};

