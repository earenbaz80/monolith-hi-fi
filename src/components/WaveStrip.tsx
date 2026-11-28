import React, { useEffect, useRef } from 'react';
import { fitCanvas, watchCanvasSize } from '../utils/canvasSurface';
import { themeSignal, themeSignalAlpha } from '../utils/theme';

interface WaveStripProps {
  /** Frequency bins, asked once per frame; the engine owns the analyser. */
  getSpectrumData: () => Uint8Array;
  isPlaying: boolean;
  /**
   * Deep OLED drops frames to save battery. Required on purpose: the OLED strip
   * used to own this cap and the deck nearly shipped without it, painting at 60
   * fps in the one mode that exists to save power. A caller must decide.
   */
  throttled: boolean;
  /** Bars drawn across the strip. */
  bars?: number;
}

/**
 * Spectrum bars for use as a layer, not as a row.
 *
 * The OLED used to own a 40px band for this, which is exactly the height the
 * short-screen layout needed back, so the band was the first thing dropped
 * there. As an absolutely positioned background it costs no layout at all: the
 * caller sizes the box, the bars grow from its bottom edge and a paused track
 * paints a flat line instead of waking the loop for nothing.
 */
export const WaveStrip: React.FC<WaveStripProps> = ({
  getSpectrumData,
  isPlaying,
  throttled,
  bars = 36,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastDrawAt = 0;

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
      const barWidth = Math.max(1.5, (width - gap * (bars - 1)) / bars);
      // Canvas cannot resolve CSS variables, so the accent comes resolved.
      const accentColor = themeSignal();
      // A paused analyser returns near-zero bins, which would leave the strip
      // empty; a short resting comb keeps the element readable as a spectrum
      // without pretending there is sound.
      const idleColor = themeSignalAlpha(isPlaying ? 0.55 : 0.4);

      for (let i = 0; i < bars; i++) {
        const binIndex = Math.min(data.length - 1, Math.floor(Math.pow(i / bars, 1.35) * 64));
        // A silent strip is a short, even comb rather than an empty box. With
        // sound the curve is amplified: most bins of a real mix sit under a
        // third of the range, and this strip is a background, not a meter.
        const raw = isPlaying
          ? Math.min(1, Math.pow(data[binIndex] / 255, 0.7) * 1.7)
          : 0.3;
        const barH = Math.max(1.5, raw * (height - 2));

        ctx.fillStyle = raw > 0.68 ? accentColor : idleColor;
        ctx.fillRect(i * (barWidth + gap), height - barH, barWidth, barH);
      }

      ctx.restore();
    };

    const render = (now: number) => {
      if (throttled && isPlaying && now - lastDrawAt < 165) {
        rafId = window.requestAnimationFrame(render);
        return;
      }
      lastDrawAt = now;

      drawFrame();

      // A paused analyser repaints the same frame, so the loop stops and the
      // isPlaying dependency restarts it when sound comes back.
      if (!isPlaying) {
        return;
      }
      rafId = window.requestAnimationFrame(render);
    };

    const stopWatchingSize = watchCanvasSize(canvas, drawFrame);

    // First frame synchronously: the default 300x150 bitmap must never reach
    // the screen, not even for the frame before the first animation frame.
    drawFrame();
    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
      stopWatchingSize();
    };
  }, [bars, getSpectrumData, isPlaying, throttled]);

  return <canvas ref={canvasRef} className="w-full h-full block" aria-hidden="true" />;
};
