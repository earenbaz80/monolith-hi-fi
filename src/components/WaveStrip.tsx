import React, { useEffect, useRef } from 'react';
import { fitCanvas, watchCanvasSize } from '../utils/canvasSurface';
import { themeSignal, themeSignalAlpha } from '../utils/theme';
import { WaveStyle } from '../utils/waveStyle';

interface WaveStripProps {
  /** Frequency bins, asked once per frame; the engine owns the analyser. */
  getSpectrumData: () => Uint8Array;
  /** Time-domain samples (128 = silence), for the trace styles. */
  getWaveformData: () => Uint8Array;
  style: WaveStyle;
  /**
   * Display normalization from the track's stored loudness, so a hot master
   * and a quiet one draw a similar shape. Never touches the audio.
   */
  gain: number;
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
/**
 * Paused height as a fraction of the strip: a resting comb, not a void. It has
 * to clear the label band the strip erases at the bottom, or the bed reads as a
 * five-pixel smudge instead of an idle analyzer.
 */
const RESTING_BAR = 0.62;
/**
 * Amplitude curve. A loud master puts almost every bin near the top of the
 * range, so a plain boost turned the strip into a solid wall; the bar tops keep
 * 6px of air and the curve stays shy of the ceiling on purpose.
 */
const BIN_GAMMA = 0.8;
const BIN_GAIN = 1.1;
/** Deep OLED frame budget, in ms. */
const THROTTLE_MS = 165;

interface Frame {
  width: number;
  height: number;
  /**
   * Height of the band the caller erases under the button labels. Shapes that
   * grow from the bottom ignore it, but a radial one has to know where its floor
   * really is or the fan starts under the mask and reads as debris.
   */
  labelBand?: number;
}

/**
 * Paused shape: a shallow dome instead of one flat height. A uniform comb read
 * as a solid, muddy band on the dark chassis; a contour reads as an idle
 * analyzer even when every bar is synthetic.
 */
function restingLevel(index: number): number {
  const center = (BARS - 1) / 2;
  const falloff = Math.exp(-Math.pow((index - center) / (BARS * 0.26), 2));
  return RESTING_BAR * (0.45 + 0.55 * falloff);
}

/** Normalised bar level for bin `index`, resting when nothing is playing. */
function barLevel(
  spectrum: Uint8Array,
  index: number,
  playing: boolean,
  gain: number
): number {
  const binIndex = Math.min(spectrum.length - 1, Math.floor(Math.pow(index / BARS, 1.35) * 64));
  if (!playing) return restingLevel(index);
  return Math.min(1, Math.pow((spectrum[binIndex] ?? 0) / 255, BIN_GAMMA) * BIN_GAIN * gain);
}

/** Vertical gradient shared by every shape: dense at the base, bright at the tip. */
function signalGradient(
  ctx: CanvasRenderingContext2D,
  { height }: Frame,
  playing: boolean
): CanvasGradient {
  const gradient = ctx.createLinearGradient(0, height, 0, 0);
  // The base is nearly clear: the label band below is erased anyway, and a
  // solid base made the idle comb read as a dirty stripe on the dark chassis.
  gradient.addColorStop(0, themeSignalAlpha(0.02));
  gradient.addColorStop(0.3, themeSignalAlpha(playing ? 0.34 : 0.42));
  gradient.addColorStop(0.62, themeSignalAlpha(playing ? 0.55 : 0.62));
  gradient.addColorStop(1, themeSignal());
  return gradient;
}

/** Bottom-anchored comb. */
function paintBars(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  spectrum: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const { width, height } = frame;
  const gap = 2;
  const barWidth = Math.max(1.5, (width - gap * (BARS - 1)) / BARS);
  ctx.fillStyle = signalGradient(ctx, frame, playing);

  for (let i = 0; i < BARS; i++) {
    const raw = barLevel(spectrum, i, playing, gain);
    const barH = Math.max(1.5, raw * (height - 6));
    ctx.fillRect(i * (barWidth + gap), height - barH, barWidth, barH);
  }
}

/** The same comb reflected around the middle, with a hairline axis. */
function paintMirror(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  spectrum: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const { width, height } = frame;
  const gap = 2;
  const barWidth = Math.max(1.5, (width - gap * (BARS - 1)) / BARS);
  const axis = height / 2;
  ctx.fillStyle = signalGradient(ctx, frame, playing);

  for (let i = 0; i < BARS; i++) {
    const raw = barLevel(spectrum, i, playing, gain);
    // Height is the half strip, so the reflected shape never eats the axis.
    const barH = Math.max(1, raw * (axis - 4));
    const x = i * (barWidth + gap);
    ctx.fillRect(x, axis - barH, barWidth, barH);
    ctx.fillRect(x, axis, barWidth, barH);
  }

  ctx.fillStyle = themeSignalAlpha(playing ? 0.35 : 0.22);
  ctx.fillRect(0, Math.round(axis), width, 1);
}

/** Segmented columns: a VU ladder instead of a continuous bar. */
function paintLed(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  spectrum: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const { width, height } = frame;
  const gap = 2;
  const barWidth = Math.max(1.5, (width - gap * (BARS - 1)) / BARS);
  const step = 3;
  const blockHeight = 2;

  for (let i = 0; i < BARS; i++) {
    const raw = barLevel(spectrum, i, playing, gain);
    const litHeight = Math.max(blockHeight, raw * (height - 6));
    const x = i * (barWidth + gap);
    for (let y = height - blockHeight; y > height - litHeight - blockHeight; y -= step) {
      // Blocks brighten towards the tip, which is where the eye lands.
      const depth = (height - y) / Math.max(1, height);
      ctx.fillStyle = themeSignalAlpha(Math.min(0.95, 0.2 + depth * 0.9));
      ctx.fillRect(x, y, barWidth, blockHeight);
    }
  }
}

/** Dot rows in the matrix display. Odd counts keep a dot on the axis between two.
 *  Nine fits the strip height with a dot every ~7px, the classic LED panel
 *  resolution, without the dots turning into a dotted line. */
const MATRIX_ROWS = 9;
/** Spokes in the radial fan: dense enough to read as a field, cheap to paint. */
const RADIAL_SPOKES = 56;

/**
 * The level quantised into a lattice: a dot-matrix panel instead of a bar. Every
 * column lights whole rows, so the shape steps instead of easing, and the dots
 * that are off stay as a faint grid so silence still reads as a display.
 */
function paintMatrix(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  spectrum: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const { width, height } = frame;
  const gap = 2;
  const columnWidth = Math.max(1.5, (width - gap * (BARS - 1)) / BARS);
  const cellHeight = (height - 4) / MATRIX_ROWS;
  const radius = Math.max(0.9, Math.min(columnWidth, cellHeight - 1.6) / 2);

  for (let i = 0; i < BARS; i++) {
    const raw = barLevel(spectrum, i, playing, gain);
    const litRows = Math.max(1, Math.round(raw * MATRIX_ROWS));
    const x = i * (columnWidth + gap) + columnWidth / 2;

    for (let row = 0; row < MATRIX_ROWS; row++) {
      const y = height - 2 - (row + 0.5) * cellHeight;
      const lit = row < litRows;
      // Lit dots brighten towards the tip, where the eye lands; the rest of the
      // lattice is a ghost so the panel keeps its shape with no signal.
      ctx.fillStyle = lit
        ? themeSignalAlpha(Math.min(0.95, 0.3 + (row / MATRIX_ROWS) * 0.65))
        : themeSignalAlpha(0.05);
      ctx.beginPath();
      ctx.arc(x, y, lit ? radius : radius * 0.62, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * A polar read of the same spectrum: spokes sweep a half fan out of the bottom
 * centre. The reach is normalised to an ellipse, not a circle, so the fan fills
 * a wide strip instead of leaving two empty ends.
 */
function paintRadial(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  spectrum: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const { width, height } = frame;
  const cx = width / 2;
  // The origin sits just inside the erased band, so the fan opens inside the
  // visible strip instead of being cut mid-arm by the label mask.
  const band = frame.labelBand ?? 0;
  const cy = height - band + 2;
  const rx = width * 0.47;
  const ry = Math.max(4, cy - 5);
  const inner = Math.min(rx, ry) * 0.12;
  const lineWidth = Math.max(1.6, width / (RADIAL_SPOKES * 2.6));

  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < RADIAL_SPOKES; i++) {
    const t = i / (RADIAL_SPOKES - 1);
    // The same bins and smoothing as the comb, so the fan is the same signal
    // read another way and not a second measurement.
    const raw = barLevel(spectrum, Math.round(t * (BARS - 1)), playing, gain);
    const angle = Math.PI + t * Math.PI;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const envelope = 1 / Math.sqrt((cos / rx) ** 2 + (sin / ry) ** 2);
    // Slightly lifted so the arms read as a fan and not as a fringe: the comb's
    // own curve is tuned for heights, and a radius shows a small level as a dot.
    // Idle is a shallow, even fan: the dome of the comb becomes a solid wedge at
    // this density, so the resting bed keeps its distance instead.
    const level = playing ? Math.pow(Math.max(0.04, raw), 0.85) : 0.3;
    const reach = inner + level * (envelope - inner);
    // The envelope is an ellipse, so the arms that lie flat along the base are
    // the longest ones; weighting by how upright they are keeps those two from
    // reading as horizontal scratches under the buttons.
    const upright = 0.5 + 0.5 * Math.abs(sin);
    const alpha = (playing ? 0.4 + raw * 0.55 : 0.36) * upright;

    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = themeSignalAlpha(Math.min(0.95, alpha));
    ctx.fillRect(inner, -lineWidth / 2, reach - inner, lineWidth);
    ctx.restore();
  }
  ctx.restore();
}

/** Samples of the time domain as y positions across the strip. */
function tracePoints(wave: Uint8Array, frame: Frame, gain: number): { x: number; y: number }[] {
  const { width, height } = frame;
  const axis = height / 2;
  const amplitude = axis - 4;
  const count = Math.min(wave.length, 96);
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const sample = Math.max(-1, Math.min(1, (((wave[i] ?? 128) - 128) / 128) * gain));
    points.push({ x: (i / (count - 1)) * width, y: axis - sample * amplitude });
  }
  return points;
}

function strokeTrace(
  ctx: CanvasRenderingContext2D,
  points: { x: number; y: number }[],
  color: string,
  lineWidth: number,
  blur: number
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.stroke();
  ctx.shadowBlur = 0;
}

/** One glowing oscilloscope line. */
function paintScope(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  wave: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const points = tracePoints(wave, frame, gain);
  const accent = themeSignal();
  // A soft pass underneath reads as phosphor; the crisp pass on top keeps it sharp.
  strokeTrace(ctx, points, themeSignalAlpha(playing ? 0.22 : 0.16), 5, 10);
  strokeTrace(ctx, points, accent, 1.5, 4);

  ctx.fillStyle = themeSignalAlpha(0.28);
  ctx.fillRect(0, Math.round(frame.height / 2), frame.width, 1);
}

/** The trace mirrored into a filled band. */
function paintRibbon(
  ctx: CanvasRenderingContext2D,
  frame: Frame,
  wave: Uint8Array,
  playing: boolean,
  gain: number
): void {
  const points = tracePoints(wave, frame, gain);
  const axis = frame.height / 2;
  const gradient = ctx.createLinearGradient(0, 0, 0, frame.height);
  gradient.addColorStop(0, themeSignalAlpha(playing ? 0.5 : 0.34));
  gradient.addColorStop(0.5, themeSignalAlpha(playing ? 0.16 : 0.12));
  gradient.addColorStop(1, themeSignalAlpha(playing ? 0.5 : 0.34));

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  points.forEach((point) => ctx.lineTo(point.x, point.y));
  for (let i = points.length - 1; i >= 0; i--) {
    ctx.lineTo(points[i].x, axis + (axis - points[i].y));
  }
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  strokeTrace(ctx, points, themeSignal(), 1.25, 6);
}

/**
 * Spectrum bars and waveform traces for use as a layer, not as a row.
 *
 * The OLED used to own a 40px band for this, which is exactly the height the
 * short-screen layout needed back. As the background of a box the caller sizes
 * it costs no layout at all: shapes grow from the edges of that box and a paused
 * track paints a resting comb (or a flat trace) instead of waking the loop for
 * nothing.
 */
export const WaveStrip: React.FC<WaveStripProps> = ({
  getSpectrumData,
  getWaveformData,
  style,
  gain,
  isPlaying,
  throttled,
}) => {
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

      // Erase whatever the shape painted over the button labels: the dock draws
      // its icons and captions inside this strip, and in a bright theme (CRT
      // phosphor) solid bars behind them drowned the text. Masking the ink is
      // uniform across every style instead of one fade per shape.
      const labelBand = Math.min(24, height * 0.36);
      const frame: Frame = { width, height, labelBand };

      if (style === 'bars') {
        paintBars(ctx, frame, getSpectrumData(), isPlaying, gain);
      } else if (style === 'mirror') {
        paintMirror(ctx, frame, getSpectrumData(), isPlaying, gain);
      } else if (style === 'led') {
        paintLed(ctx, frame, getSpectrumData(), isPlaying, gain);
      } else if (style === 'matrix') {
        paintMatrix(ctx, frame, getSpectrumData(), isPlaying, gain);
      } else if (style === 'radial') {
        paintRadial(ctx, frame, getSpectrumData(), isPlaying, gain);
      } else {
        const wave = getWaveformData();
        if (style === 'scope') paintScope(ctx, frame, wave, isPlaying, gain);
        else paintRibbon(ctx, frame, wave, isPlaying, gain);
      }

      const softBand = Math.min(height * 0.6, labelBand + 8);
      const labelFade = ctx.createLinearGradient(0, height, 0, height - softBand);
      // Flat across the caption row, then a fade that starts above it: a fade
      // that ended exactly at the band left every comb and ladder with a straight
      // bottom edge, as if the strip had been cut.
      labelFade.addColorStop(0, 'rgba(0, 0, 0, 1)');
      labelFade.addColorStop(0.55, 'rgba(0, 0, 0, 1)');
      labelFade.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = labelFade;
      ctx.fillRect(0, height - softBand, width, softBand);
      ctx.globalCompositeOperation = 'source-over';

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
  }, [gain, getSpectrumData, getWaveformData, isPlaying, style, throttled]);

  return <canvas ref={canvasRef} className="w-full h-full block" aria-hidden="true" />;
};
