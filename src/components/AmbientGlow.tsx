import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useDeepOled } from '../context/DeepOledContext';

interface AmbientGlowProps {
  active?: boolean;
  pulse?: boolean;
  tone?: 'orange' | 'emerald';
  intensity?: 'subtle' | 'medium';
  as?: 'div' | 'span';
  className?: string;
}

export const AmbientGlow: React.FC<AmbientGlowProps> = ({
  active = true,
  pulse = false,
  tone = 'orange',
  intensity = 'subtle',
  as = 'div',
  className = 'rounded-xl',
}) => {
  const shouldReduceMotion = useReducedMotion();
  const { active: deepOledActive } = useDeepOled();

  const gradientStyle: React.CSSProperties =
    tone === 'emerald'
      ? {
          background:
            'radial-gradient(circle at 50% 50%, rgba(16, 185, 129, 0.42) 0%, rgba(16, 185, 129, 0.14) 55%, rgba(16, 185, 129, 0) 80%)',
        }
      : {
          background:
            'radial-gradient(circle at 50% 50%, rgba(var(--signal-rgb), 0.44) 0%, rgba(var(--signal-rgb), 0.15) 55%, rgba(var(--signal-rgb), 0) 80%)',
        };

  const baseOpacity = intensity === 'medium' ? 0.62 : 0.46;
  const peakOpacity = intensity === 'medium' ? 0.88 : 0.7;
  const lowOpacity = intensity === 'medium' ? 0.34 : 0.24;

  const isEffectiveActive = active && !deepOledActive;
  const isEffectivePulse = pulse && !deepOledActive && !shouldReduceMotion;

  const animateProps = !isEffectiveActive
    ? { opacity: 0 }
    : isEffectivePulse
      ? { opacity: [lowOpacity, peakOpacity, lowOpacity] }
      : { opacity: baseOpacity };

  const transitionProps =
    isEffectiveActive && isEffectivePulse
      ? {
          duration: 3.2,
          repeat: Infinity,
          ease: 'easeInOut' as const,
        }
      : {
          duration: shouldReduceMotion ? 0.01 : 0.28,
          ease: [0.16, 1, 0.3, 1] as const,
        };

  // `inset-0`, not `-inset-1`: a glow grown 4px past its card counts as
  // scrollable overflow of whichever box scrolls (the console panel), where it
  // showed up as a phantom scrollbar at the bottom of the list. The blur still
  // paints the halo outside the box, because filter output never adds to the
  // scrollable overflow area.
  const sharedClass = `pointer-events-none absolute inset-0 z-0 blur-md ${className}`;

  if (as === 'span') {
    return (
      <motion.span
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={animateProps}
        transition={transitionProps}
        style={gradientStyle}
        className={sharedClass}
      />
    );
  }

  return (
    <motion.div
      aria-hidden="true"
      initial={{ opacity: 0 }}
      animate={animateProps}
      transition={transitionProps}
      style={gradientStyle}
      className={sharedClass}
    />
  );
};
