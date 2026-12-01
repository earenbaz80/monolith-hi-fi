import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { useDeepOled } from '../context/DeepOledContext';

interface AutoScrollTextProps {
  text: string;
  className?: string;
  textClassName?: string;
  speedPxPerSec?: number;
  /** Tooltip, when the visible text is a summary and the detail has to fit. */
  titleText?: string;
  /**
   * Never scrolls: one line, ellipsis at the end, full text in the tooltip.
   * A readout that moves is unreadable; a label that is cut on both sides by
   * the scroll mask reads as broken, so the places that only need to name
   * something use this instead.
   */
  truncate?: boolean;
}

export const AutoScrollText: React.FC<AutoScrollTextProps> = ({
  text,
  className = '',
  textClassName = '',
  speedPxPerSec = 32,
  titleText,
  truncate = false,
}) => {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const { active: deepOledActive } = useDeepOled();
  const [overflowPx, setOverflowPx] = useState<number>(0);

  useEffect(() => {
    const container = containerRef.current;
    const content = textRef.current;
    if (!container || !content || truncate) return;

    const measure = () => {
      const diff = Math.ceil(content.scrollWidth - container.clientWidth);
      setOverflowPx(diff > 2 ? diff : 0);
    };

    measure();

    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
    ro?.observe(container);
    ro?.observe(content);
    window.addEventListener('resize', measure);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [text, truncate]);

  const isScrolling = !truncate && overflowPx > 0 && !shouldReduceMotion && !deepOledActive;
  const durationSec = Math.max(5.5, (overflowPx * 2) / speedPxPerSec + 3.2);

  return (
    <span
      ref={containerRef}
      title={titleText ?? text}
      className={`block relative overflow-hidden max-w-full ${
        isScrolling ? 'hifi-autoscroll-mask' : ''
      } ${className}`}
    >
      <span
        ref={textRef}
        className={
          truncate
            ? `block truncate ${textClassName}`
            : `inline-block whitespace-nowrap will-change-transform ${
                isScrolling ? 'animate-hifi-autoscroll' : overflowPx > 0 ? 'truncate max-w-full align-bottom' : ''
              } ${textClassName}`
        }
        style={
          isScrolling
            ? ({
                '--autoscroll-distance': `-${overflowPx}px`,
                '--autoscroll-duration': `${durationSec.toFixed(2)}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </span>
  );
};
