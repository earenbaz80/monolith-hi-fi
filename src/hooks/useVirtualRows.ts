import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/**
 * One row plus the 6px gap that `space-y-1.5` puts between rows. The row itself
 * is 76px tall, which is also its `contain-intrinsic-size` in index.css.
 */
export const ROW_PITCH = 82;
/** Rows rendered beyond the viewport, so fast scrolling does not show blanks. */
const OVERSCAN = 4;

export interface VirtualRowsResult {
  /** The box that clips the list: it scrolls itself, or the document does. */
  listRef: RefObject<HTMLDivElement | null>;
  start: number;
  end: number;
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
    if (!box || !enabled) {
      setRange((prev) => (prev.start === 0 && prev.end === count ? prev : { start: 0, end: count }));
      return;
    }

    // Viewport maths instead of raw offsets: the visible slice of the box is the
    // intersection of its rect with the window and with every ancestor that
    // clips it, which holds whether the document scrolls (the list grows with
    // its content) or the box does (fixed height).
    const rect = box.getBoundingClientRect();
    const { top: viewportTop, bottom: viewportBottom } = visibleSlice(box);
    const visibleHeight = Math.max(0, viewportBottom - viewportTop);
    const offset = box.scrollTop + (viewportTop - rect.top);
    const firstVisible = Math.floor(offset / ROW_PITCH);
    const span = Math.ceil(visibleHeight / ROW_PITCH) + OVERSCAN * 2 + 1;
    const start = Math.max(0, Math.min(Math.max(0, count - 1), firstVisible - OVERSCAN));
    const end = Math.max(start, Math.min(count, start + span));

    setRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [count, enabled]);

  // Layout effect, not effect: the first measurement must land in the same
  // commit as the rows, so the list never paints a window it then replaces.
  useLayoutEffect(() => {
    compute();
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

  return {
    listRef,
    start: enabled ? range.start : 0,
    end: enabled ? range.end : count,
  };
}
