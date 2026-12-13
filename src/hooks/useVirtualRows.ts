import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/**
 * Fallback pitch and gap: one row plus the `space-y-1.5` gap between rows. The
 * row mixes px with rem, so the real pitch moves with the system font; it is
 * measured off the row on screen and these only cover the first paint.
 */
export const ROW_PITCH = 82;
export const ROW_GAP = 6;
/** Rows rendered beyond the viewport, so fast scrolling does not show blanks. */
const OVERSCAN = 4;

export interface VirtualRowsResult {
  /** The box that clips the list: it scrolls itself, or the document does. */
  listRef: RefObject<HTMLDivElement | null>;
  start: number;
  end: number;
  /** Measured row plus gap, so the caller's spacers match the browser. */
  pitch: number;
  /** Measured gap between rows (`space-y`-style margin). */
  gap: number;
  /** Scrolls so the given row lands at the top of the box. */
  jumpTo: (rowIndex: number) => void;
}

/**
 * The slice of `box` that can actually be seen, in viewport coordinates: its
 * rect cut by the window and by every ancestor that clips it. The console
 * panel scrolls, so it hides part of the list with its own edge; measuring
 * against `window.innerHeight` alone would count those hidden rows as visible
 * and mount them.
 */
function visibleSlice(box: HTMLElement): { top: number; bottom: number } {
  const rect = box.getBoundingClientRect();
  let top = Math.max(rect.top, 0);
  let bottom = Math.min(rect.bottom, window.innerHeight);

  for (let el = box.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'hidden' && overflowY !== 'clip') {
      continue;
    }
    const r = el.getBoundingClientRect();
    // clientTop/clientHeight are the padding box: the border and the ancestor's
    // own scrollbar do not show content, so they must not count as visible.
    top = Math.max(top, r.top + el.clientTop);
    bottom = Math.min(bottom, r.top + el.clientTop + el.clientHeight);
  }

  return { top, bottom: Math.max(top, bottom) };
}

/**
 * Renders only the rows around the viewport.
 *
 * Mounting 400 rows is what froze the main thread for seconds when a search was
 * cleared: the cost was the row tree itself (motion wrapper, auto-scroll text,
 * icons, image), not the painting, so `content-visibility` could not help — the
 * work happens before anything is painted. With a window the list mounts ~20
 * rows and the freeze disappears.
 *
 * The consumer keeps the scroll height at its real value with spacers, so the
 * scrollbar does not jump and scrolling stays the browser's own: no wheel or
 * touch handling is intercepted anywhere.
 */
export function useVirtualRows(count: number, enabled: boolean): VirtualRowsResult {
  const listRef = useRef<HTMLDivElement | null>(null);
  // The pitch lives here: only the list knows the row that is actually on
  // screen. A ref keeps `compute` from being rebuilt on every measurement.
  const pitchRef = useRef(ROW_PITCH);
  const gapRef = useRef(ROW_GAP);
  const [geometry, setGeometry] = useState({ pitch: ROW_PITCH, gap: ROW_GAP });

  /**
   * The row is partly sized in rem (and its `content-visibility` placeholder is
   * 76px), so neither a constant nor the distance between two rows is reliable
   * on the first frame: the offsetHeight of the row in view is. The gap is that
   * row's own margin-top, which is what `space-y` puts there.
   */
  const measureGeometry = useCallback((box: HTMLElement) => {
    const first = box.querySelector<HTMLElement>('[data-row-index]');
    if (!first || first.offsetHeight <= 0) return;

    // Tailwind's `space-y` puts the gap on every row but the last, as
    // margin-bottom; older stacks put it as the next row's margin-top.
    const own = getComputedStyle(first);
    const next = first.nextElementSibling;
    const gap =
      Number.parseFloat(own.marginBottom) ||
      (next && next.hasAttribute('data-row-index')
        ? Number.parseFloat(getComputedStyle(next).marginTop) || 0
        : 0) ||
      gapRef.current;
    const pitch = first.offsetHeight + gap;

    if (Math.abs(pitch - pitchRef.current) > 0.5 || Math.abs(gap - gapRef.current) > 0.5) {
      pitchRef.current = pitch;
      gapRef.current = gap;
      setGeometry({ pitch, gap });
    }
  }, []);

  // The first render must already be a window: mounting the whole list once and
  // shrinking afterwards would pay the very cost this hook exists to avoid.
  const [range, setRange] = useState(() => ({
    start: 0,
    end: enabled ? Math.min(count, 20) : count,
  }));

  // Deliberately synchronous: this is one rect read plus a setState, and doing
  // it inside the scroll event keeps the window correct even when animation
  // frames are throttled (background tab, reduced motion, automated checks).
  const compute = useCallback(() => {
    const box = listRef.current;
    if (!enabled) {
      setRange((prev) => (prev.start === 0 && prev.end === count ? prev : { start: 0, end: count }));
      return;
    }
    // A panel that starts closed has no box yet: keep the window the first
    // open will render instead of expanding to the whole list.
    if (!box) return;

    // Viewport maths instead of raw offsets: the visible slice of the box is the
    // intersection of its rect with the window and with every ancestor that
    // clips it, which holds whether the document scrolls (the list grows with
    // its content) or the box does (fixed height).
    measureGeometry(box);

    const rect = box.getBoundingClientRect();
    const { top: viewportTop, bottom: viewportBottom } = visibleSlice(box);
    const visibleHeight = Math.max(0, viewportBottom - viewportTop);
    const offset = box.scrollTop + (viewportTop - rect.top);
    // The pitch is the measured row, not a 76px guess: with a 61px row the
    // spacers used to claim 82 and the scrollbar overstated the list by 15px a
    // row (and understated it at large type).
    const pitch = pitchRef.current;
    const firstVisible = Math.floor(offset / pitch);
    const span = Math.ceil(visibleHeight / pitch) + OVERSCAN * 2 + 1;
    const start = Math.max(0, Math.min(Math.max(0, count - 1), firstVisible - OVERSCAN));
    const end = Math.max(start, Math.min(count, start + span));

    setRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [count, enabled, measureGeometry]);

  // Layout effect, not effect: the first measurement must land in the same
  // commit as the rows, so the list never paints a window it then replaces.
  // It runs on every commit because a panel that was closed when the range was
  // last computed gets its box here, and nothing else would recompute it.
  useLayoutEffect(() => {
    compute();
  });

  useLayoutEffect(() => {
    if (!enabled) return;

    // `scroll` does not bubble, so the capture phase catches the document's
    // scrolling and the box's own in a single listener.
    const onScroll = () => compute();
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [compute, enabled]);

  /**
   * The A–Z rail lands on a row the window has not mounted, so it cannot scroll
   * to an element first: it sets the offset from the measured pitch to mount the
   * area, and the row's real position corrects it once it renders.
   */
  const pendingJumpRef = useRef<number | null>(null);
  const jumpTo = useCallback(
    (rowIndex: number) => {
      const box = listRef.current;
      if (!box) return;
      const row = Math.max(0, Math.min(Math.max(0, count - 1), rowIndex));
      box.scrollTop = row * pitchRef.current;
      compute();
      pendingJumpRef.current = row;
    },
    [compute, count]
  );

  // The pitch comes from one row, so over thousands of rows the estimate drifts
  // and the letter would land a few rows off. The mounted row knows its real
  // place, so the jump ends on it. The window re-renders after the first fix and
  // can move the row again, so it repeats for a few frames until it stays put.
  const settleRunRef = useRef(false);
  useLayoutEffect(() => {
    const row = pendingJumpRef.current;
    const box = listRef.current;
    // A render while the loop runs must not start a second one.
    if (row === null || !box || settleRunRef.current) return;
    settleRunRef.current = true;

    const aligned = () => {
      const target = box.querySelector<HTMLElement>(`[data-row-index="${row}"]`);
      if (!target) return true;
      // The box pads its own edge, so the row goes to the content top, not the
      // border.
      const padTop = Number.parseFloat(getComputedStyle(box).paddingTop) || 0;
      const contentTop = box.getBoundingClientRect().top + box.clientTop + padTop;
      const delta = target.getBoundingClientRect().top - contentTop;
      if (Math.abs(delta) <= 1) return true;
      box.scrollTop += delta;
      compute();
      return false;
    };

    let frames = 0;
    const settle = () => {
      frames += 1;
      const done = aligned();
      if (!done && frames < 6) {
        requestAnimationFrame(settle);
        return;
      }
      pendingJumpRef.current = null;
      settleRunRef.current = false;
      compute();
    };
    settle();
  });

  return {
    listRef,
    start: enabled ? range.start : 0,
    end: enabled ? range.end : count,
    pitch: geometry.pitch,
    gap: geometry.gap,
    jumpTo,
  };
}
