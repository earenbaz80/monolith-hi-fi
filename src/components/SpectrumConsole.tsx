import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MoonStar, Pause, Play } from 'lucide-react';
import { GainMode, Track } from '../types/audio';
import { useDeepOled } from '../context/DeepOledContext';
import { useI18n } from '../context/LanguageContext';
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

    const draw = (now: number) => {
      if (deepOledActive && isPlaying && now - lastWaveDrawRef.current < 200) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }
      lastWaveDrawRef.current = now;

      const dpr = deepOledActive ? 1 : window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w > 0 && h > 0 && (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr))) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (w > 0 && h > 0) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        // Subtle reference grid
        ctx.strokeStyle = deepOledActive ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        const freq = getSpectrumData();
        const wave = getWaveformData();

        // Background FFT bars (omitted in Deep OLED to reduce pixel power)
        if (!deepOledActive) {
          const bars = 48;
          const bw = w / bars;
          for (let i = 0; i < bars; i++) {
            const idx = Math.min(freq.length - 1, Math.floor((i / bars) * 90));
            const val = isPlaying ? freq[idx] / 255 : 0.03;
            const bh = val * (h * 0.72);
            ctx.fillStyle = val > 0.7 ? themeSignalAlpha(0.35) : 'rgba(255, 255, 255, 0.1)';
            ctx.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
          }
        }

        // Live Oscilloscope trace
        ctx.beginPath();
        ctx.strokeStyle = deepOledActive && !isPlaying ? themeSignalAlpha(0.45) : themeSignal();
        ctx.lineWidth = deepOledActive ? 1.5 : 2;
        const slice = w / wave.length;
        for (let i = 0; i < wave.length; i++) {
          const v = isPlaying ? wave[i] / 128.0 : 1.0;
          const y = (v * h) / 2;
          if (i === 0) ctx.moveTo(0, y);
          else ctx.lineTo(i * slice, y);
        }
        ctx.stroke();

        ctx.restore();
      }

      // Static frame while paused: stop the loop (restarted by the isPlaying dependency).
      if (!isPlaying) {
        return;
      }
      rafId = window.requestAnimationFrame(draw);
    };

    lastWaveDrawRef.current = 0;
    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [deepOledActive, getSpectrumData, getWaveformData, isPlaying]);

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

    const renderWaterfall = (now: number) => {
      if (deepOledActive && isPlaying && now - lastWaterfallDrawRef.current < 330) {
        rafId = window.requestAnimationFrame(renderWaterfall);
        return;
      }
      lastWaterfallDrawRef.current = now;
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

      const shouldAdvance = !isFrozen && (!reducedMotion || frameCounter % 6 === 0);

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

      // Draw scaled buffer onto visible Hi-DPI canvas with subtle analog graticule overlay
      const dpr = deepOledActive ? 1 : window.devicePixelRatio || 1;
      const w = displayCanvas.clientWidth;
      const h = displayCanvas.clientHeight;
      if (w > 0 && h > 0 && (displayCanvas.width !== Math.round(w * dpr) || displayCanvas.height !== Math.round(h * dpr))) {
        displayCanvas.width = Math.round(w * dpr);
        displayCanvas.height = Math.round(h * dpr);
      }

      if (w > 0 && h > 0) {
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
      }

      // Static frame while paused: stop the loop (restarted by the isPlaying dependency).
      if (!isPlaying) {
        return;
      }
      rafId = window.requestAnimationFrame(renderWaterfall);
    };

    lastWaterfallDrawRef.current = 0;
    rafId = window.requestAnimationFrame(renderWaterfall);
    return () => window.cancelAnimationFrame(rafId);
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
              className="-inset-1 rounded-xl"
            />
            <button
              type="button"
              onClick={onToggleAutoGain}
              aria-pressed={autoGain}
              className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap tabular-nums ${
                autoGain
                  ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white'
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
          className="-inset-1 rounded-2xl"
        />
        <div
          data-crt
          className={`relative z-10 rounded-2xl p-3.5 transition-colors ${
            deepOledActive ? 'bg-black border border-white/10' : 'bg-[#090A0C] shadow-inner'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5 font-mono text-[10px] text-neutral-400">
            <span>{t.spec.oscTitle}</span>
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
          className="-inset-1 rounded-2xl"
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
                    className="-inset-1 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => setPalette('amber')}
                    className={`relative z-10 px-2 py-1 rounded-md font-mono text-[10px] transition-colors cursor-pointer whitespace-nowrap ${
                      palette === 'amber'
                        ? 'bg-[var(--signal)] text-white'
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
                    className="-inset-1 rounded-lg"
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
                  className="-inset-1 rounded-lg"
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
          <div className="font-display text-xl font-bold text-[var(--signal)] mt-0.5 tabular-nums">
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

