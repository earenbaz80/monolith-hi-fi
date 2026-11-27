/**
 * Canvas surfaces for the animated panels.
 *
 * A canvas keeps a 300x150 bitmap until someone sets `width`/`height`, and the
 * browser then stretches that bitmap over the CSS box. Sizing it from the box and
 * the device pixel ratio has to happen outside the draw loop as well: the loop is
 * stopped while paused and a resized bitmap is cleared, so whoever resizes must
 * also repaint.
 */

export interface CanvasBox {
  /** CSS width the drawing code should use. */
  width: number;
  /** CSS height the drawing code should use. */
  height: number;
  /** Raster density the bitmap was set to. */
  dpr: number;
}

/**
 * Fits the bitmap to the canvas' current CSS box at `dpr` and returns the CSS
 * size to draw in, or null when the box is not laid out yet.
 */
export function fitCanvas(canvas: HTMLCanvasElement, dpr: number): CanvasBox | null {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return null;

  const bitmapWidth = Math.round(width * dpr);
  const bitmapHeight = Math.round(height * dpr);
  if (canvas.width !== bitmapWidth || canvas.height !== bitmapHeight) {
    canvas.width = bitmapWidth;
    canvas.height = bitmapHeight;
  }

  return { width, height, dpr };
}

/**
 * Paints the first frame as soon as the canvas has a box.
 *
 * A panel mounts before it is laid out (it animates in), so the synchronous
 * first paint can find a zero box and leave the default 300x150 bitmap stretched
 * over the CSS box. `watchCanvasSize` alone would not help there: the observer is
 * only delivered while the browser renders, which a background tab or a paused
 * display may not do for a while. This retries a bounded number of times and
 * returns the cleanup.
 */
export function paintWhenLaid(
  measure: () => CanvasBox | null,
  paint: (box: CanvasBox) => void,
  attempts = 8,
  intervalMs = 50
): () => void {
  let cancelled = false;
  let timer = 0;

  const attempt = () => {
    if (cancelled) return;
    const box = measure();
    if (box) {
      paint(box);
      return;
    }
    if (--attempts <= 0) return;
    timer = window.setTimeout(attempt, intervalMs);
  };
  attempt();

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}

/**
 * Calls `repaint` whenever something that changes the bitmap size changes: the
 * canvas' own box, the viewport (which drives the compact height) or the raster
 * density (zoom, another display). Returns the cleanup.
 */
export function watchCanvasSize(canvas: HTMLCanvasElement, repaint: () => void): () => void {
  const observer = new ResizeObserver(repaint);
  observer.observe(canvas);
  window.addEventListener('resize', repaint);

  let ratioQuery: MediaQueryList | null = null;
  function onRatioChange() {
    watchRatio();
    repaint();
  }
  function watchRatio() {
    ratioQuery?.removeEventListener('change', onRatioChange);
    ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    ratioQuery.addEventListener('change', onRatioChange);
  }
  watchRatio();

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', repaint);
    ratioQuery?.removeEventListener('change', onRatioChange);
  };
}
