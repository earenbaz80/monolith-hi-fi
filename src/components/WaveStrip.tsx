import React, { useEffect, useRef } from 'react';
import { fitCanvas, watchCanvasSize } from '../utils/canvasSurface';
import { themeSignal, themeSignalAlpha } from '../utils/theme';

interface WaveStripProps {
  /** Frequency bins, asked once per frame; the engine owns the analyser. */
  getSpectrumData: () => Uint8Array;
  isPlaying: boolean;
  /**
   * Deep OLED drops frames to save battery. Required on purpose: the OLED strip
   * used to own this cap and the deck nearly shipped without it, painting at
   * 60 fps in the one mode that exists to save power. A caller must decide.
   */
  throttled: boolean;
}

/** Bars across the strip; the bin mapping below is tuned for this count. */
const BARS = 36;
/** Paused height as a fraction of the strip: a resting comb, not a void. */
const RESTING_BAR = 0.3;
/** Amplitude curve: most bins of a real mix sit under a third of the range. */
const BIN_GAMMA = 0.7;
const BIN_GAIN = 1.7;
/** Above this a bar takes the full accent instead of the idle tint. */
const HOT_BAR = 0.68;
/** Deep OLED frame budget, in ms. */
const THROTTLE_MS = 165;

/**
 * Spectrum bars for use as a layer, not as a row.
 *
 * The OLED used to own a 40px band for this, which is exactly the height the
 * short-screen layout needed back. As the background of a box the caller sizes
 * it costs no layout at all: the bars grow from the bottom edge of that box and
 * a paused track paints a resting comb instead of waking the loop for nothing.
 */
export const WaveStrip: React.FC<WaveStripProps> = ({ getSpectrumData, isPlaying, throttled }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let timeoutId = 0;

    // Measured on every frame: the bitmap follows the CSS box, so a panel
    // resize or a display with another pixel ratio stays crisp without
    // remounting the effect.
    const drawFrame = () => {
      const box = fitCanvas(canvas, throttled ? 1 : window.devicePixelRatio || 1);
      if (!box) return;
      const { width, height, dpr } = box;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const data = getSpectrumData();
      const gap = 2;
      const barWidth = Math.max(1.5, (width - gap * (BARS - 1)) / BARS);
      // Canvas cannot resolve CSS variables, so the accent comes resolved.
      const accentColor = themeSignal();
      const idleColor = themeSignalAlpha(isPlaying ? 0.55 : 0.4);

      for (let i = 0; i < BARS; i++) {
        const binIndex = Math.min(data.length - 1, Math.floor(Math.pow(i / BARS, 1.35) * 64));
        // A paused analyser returns near-zero bins, which would leave the strip
        // empty, so silence gets the resting comb instead of a void.
        const raw = isPlaying
          ? Math.min(1, Math.pow((data[binIndex] ?? 0) / 255, BIN_GAMMA) * BIN_GAIN)
          : RESTING_BAR;
        const barH = Math.max(1.5, raw * (height - 2));

        ctx.fillStyle = raw > HOT_BAR ? accentColor : idleColor;
        ctx.fillRect(i * (barWidth + gap), height - barH, barWidth, barH);
      }

      ctx.restore();
    };

    const render = () => {
      drawFrame();
      // A paused analyser repaints the same frame, so the loop stops and the
      // isPlaying dependency restarts it when sound comes back.
      if (!isPlaying) return;
      rafId = window.requestAnimationFrame(render);
    };

    // Deep OLED: one paint per THROTTLE_MS and, just as important, no 60 Hz
    // callback chain to pay for the frames that are skipped.
    const renderThrottled = () => {
      drawFrame();
      if (!isPlaying) return;
      timeoutId = window.setTimeout(renderThrottled, THROTTLE_MS);
    };

    const stopWatchingSize = watchCanvasSize(canvas, drawFrame);

    // First frame synchronously: the default 300x150 bitmap must never reach
    // the screen, not even for the frame before the first animation frame.
    drawFrame();
    if (isPlaying) {
      if (throttled) timeoutId = window.setTimeout(renderThrottled, THROTTLE_MS);
      else rafId = window.requestAnimationFrame(render);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
      stopWatchingSize();
    };
  }, [getSpectrumData, isPlaying, throttled]);

  return <canvas ref={canvasRef} className="w-full h-full block" aria-hidden="true" />;
};
