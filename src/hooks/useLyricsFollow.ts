import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

interface LyricsFollowOptions {
  /** Index of the line being sung, or -1 before the first one. */
  activeIndex: number;
  isPlaying: boolean;
  reducedMotion: boolean;
  /** Changing it re-arms the follow, so a new track starts following again. */
  resetKey: string | number;
}

/**
 * Follows the active lyric line by scrolling its own list, never the page.
 *
 * `scrollIntoView` walks every ancestor, so a line change could also drag the
 * page or the console panel under the reader. This measures the line against
 * the list instead and moves only that list's `scrollTop`.
 *
 * A wheel, a touch drag or a scrollbar drag is the reader asking to look
 * somewhere else, so it releases the follow and stops re-centring them;
 * `resume()` re-arms it and brings the active line back to the middle.
 */
export const useLyricsFollow = ({
  activeIndex,
  isPlaying,
  reducedMotion,
  resetKey,
}: LyricsFollowOptions) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const [following, setFollowing] = useState(true);

  const centerActiveLine = useCallback((behavior: ScrollBehavior) => {
    const list = listRef.current;
    const line = activeRef.current;
    if (!list || !line) return;
    const listBox = list.getBoundingClientRect();
    const lineBox = line.getBoundingClientRect();
    const target =
      list.scrollTop + (lineBox.top - listBox.top) - (listBox.height - lineBox.height) / 2;
    const max = Math.max(0, list.scrollHeight - list.clientHeight);
    const top = Math.min(max, Math.max(0, target));
    // A background tab never animates a smooth scroll, and someone coming back
    // to the window should find the list already on the line being sung.
    if (behavior === 'auto' || document.visibilityState === 'hidden') {
      list.scrollTop = top;
      return;
    }
    list.scrollTo({ top, behavior });
  }, []);

  useEffect(() => {
    setFollowing(true);
  }, [resetKey]);

  useEffect(() => {
    if (!following || !isPlaying || activeIndex < 0) return;
    centerActiveLine(reducedMotion ? 'auto' : 'smooth');
  }, [activeIndex, centerActiveLine, following, isPlaying, reducedMotion, resetKey]);

  const release = useCallback(() => setFollowing(false), []);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    // Tapping a line is a seek, not a scroll: only the rail around the lines
    // (and the native scrollbar) releases the follow.
    if ((event.target as HTMLElement | null)?.closest('button')) return;
    setFollowing(false);
  }, []);

  const resume = useCallback(() => {
    setFollowing(true);
    centerActiveLine(reducedMotion ? 'auto' : 'smooth');
  }, [centerActiveLine, reducedMotion]);

  // Spread on the scroll container: the list only mounts once lyrics exist, so
  // an effect with an empty dependency list would attach its listeners to null.
  const listProps = {
    ref: listRef,
    onWheel: release,
    onTouchMove: release,
    onPointerDown: handlePointerDown,
  };

  return { listProps, activeRef, following, resume };
};
