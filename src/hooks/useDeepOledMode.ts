import { useEffect, useMemo, useRef, useState } from 'react';
import { DeepOledPreference, DeepOledReason, DeepOledState } from '../context/DeepOledContext';

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
}

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
}

const LOW_BATTERY_THRESHOLD = 0.25; // <= 25% on battery
const PAUSED_IDLE_MS = 15_000; // 15s paused without interaction
const ACTIVE_IDLE_MS = 60_000; // 60s completely untouched

export function useDeepOledMode(
  isPlaying: boolean,
  preference: DeepOledPreference
): DeepOledState {
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [batteryCharging, setBatteryCharging] = useState<boolean | null>(null);
  const [isTabHidden, setIsTabHidden] = useState<boolean>(
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [isIdle, setIsIdle] = useState<boolean>(false);

  const lastActivityRef = useRef<number>(Date.now());
  const isPlayingRef = useRef<boolean>(isPlaying);

  useEffect(() => {
    const wasPlaying = isPlayingRef.current;
    isPlayingRef.current = isPlaying;
    if (!wasPlaying && isPlaying) {
      lastActivityRef.current = Date.now();
      setIsIdle(false);
    }
  }, [isPlaying]);

  // Monitor Web Battery Status API when available
  useEffect(() => {
    const nav = navigator as NavigatorWithBattery;
    if (typeof nav.getBattery !== 'function') return;

    let disposed = false;
    let batteryRef: BatteryManagerLike | null = null;

    const syncBattery = (bat: BatteryManagerLike) => {
      if (disposed) return;
      setBatteryLevel(bat.level);
      setBatteryCharging(bat.charging);
    };

    const handleChange = () => {
      if (batteryRef) syncBattery(batteryRef);
    };

    void nav
      .getBattery()
      .then((bat) => {
        if (disposed) return;
        batteryRef = bat;
        syncBattery(bat);
        bat.addEventListener('levelchange', handleChange);
        bat.addEventListener('chargingchange', handleChange);
      })
      .catch(() => {
        // Ignore unsupported/blocked battery API
      });

    return () => {
      disposed = true;
      if (batteryRef) {
        batteryRef.removeEventListener('levelchange', handleChange);
        batteryRef.removeEventListener('chargingchange', handleChange);
      }
    };
  }, []);

  // Monitor page visibility
  useEffect(() => {
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      setIsTabHidden(hidden);
      if (!hidden) {
        lastActivityRef.current = Date.now();
        setIsIdle(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Monitor user inactivity + paused idle state
  useEffect(() => {
    if (preference !== 'auto') {
      setIsIdle(false);
      return;
    }

    let lastMoveThrottle = 0;

    const markActive = (isPointerMove = false) => {
      const now = Date.now();
      if (isPointerMove) {
        if (now - lastMoveThrottle < 500) return;
        lastMoveThrottle = now;
      }
      lastActivityRef.current = now;
      setIsIdle((prev) => (prev ? false : prev));
    };

    const onPointerDown = () => markActive(false);
    const onKeyDown = () => markActive(false);
    const onWheel = () => markActive(false);
    const onTouchStart = () => markActive(false);
    const onPointerMove = () => markActive(true);

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const checker = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const threshold = isPlayingRef.current ? ACTIVE_IDLE_MS : PAUSED_IDLE_MS;
      setIsIdle(elapsed >= threshold);
    }, 3000);

    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('pointermove', onPointerMove);
      window.clearInterval(checker);
    };
  }, [preference]);

  return useMemo(() => {
    const isLowBattery =
      batteryLevel !== null &&
      batteryCharging === false &&
      batteryLevel <= LOW_BATTERY_THRESHOLD;

    let active = false;
    let reason: DeepOledReason = null;

    if (preference === 'on') {
      active = true;
      reason = 'manual';
    } else if (preference === 'off') {
      active = false;
      reason = 'off';
    } else if (isLowBattery) {
      active = true;
      reason = 'battery';
    } else if (isTabHidden) {
      active = true;
      reason = 'hidden';
    } else if (isIdle) {
      active = true;
      reason = 'idle';
    }

    return {
      active,
      preference,
      reason,
      batteryLevel,
      batteryCharging,
    };
  }, [batteryCharging, batteryLevel, isIdle, isTabHidden, preference]);
}
