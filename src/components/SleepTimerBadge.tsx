import React, { useEffect, useState } from 'react';
import { Moon } from 'lucide-react';
import { useI18n } from '../context/LanguageContext';
import { formatSleepRemaining, sleepTimerRemainingMs } from '../utils/sleepTimer';
import type { SleepTimerChoice } from '../utils/sleepTimer';

export interface SleepTimerBadgeProps {
  /** Armed mode; 'off' hides the badge. */
  choice: SleepTimerChoice;
  /** Moment the mode was armed; the badge counts down from it. */
  startedAt: number | null;
}

/**
 * The armed sleep timer, spelled out next to the music instead of only inside
 * Settings. It keeps its own one-second clock: the console hands it the moment
 * the mode was armed and nothing else, so the readout stays live without
 * re-rendering the app. The two end modes have no deadline, so they show just
 * the mode.
 *
 * Three places repeat it, all of them because the deck is out of sight there:
 * the deck's own identity row, the mobile sub-view header, and the queue sheet.
 */
export const SleepTimerBadge: React.FC<SleepTimerBadgeProps> = ({ choice, startedAt }) => {
  const { t } = useI18n();
  const [, retick] = useState(0);

  useEffect(() => {
    if (choice === 'off' || startedAt === null) return;
    const id = window.setInterval(() => retick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [choice, startedAt]);

  if (choice === 'off' || startedAt === null) return null;

  const remaining = sleepTimerRemainingMs(choice, startedAt, Date.now());
  const mode =
    choice === 'track'
      ? t.eq.sleepTimerTrack
      : choice === 'album'
        ? t.eq.sleepTimerAlbum
        : `${choice} min`;
  const countdown = remaining === null ? null : formatSleepRemaining(remaining);
  const label = countdown === null ? mode : `${mode} · ${countdown}`;

  return (
    <span
      title={`${t.eq.sleepTimerTitle}: ${label}`}
      aria-label={`${t.eq.sleepTimerTitle}: ${label}`}
      className="inline-flex items-center gap-1 shrink-0 px-1.5 h-7 rounded-lg border border-[var(--signal)]/55 bg-[var(--signal)]/10 text-[var(--signal)] font-mono text-[9px] font-semibold tracking-wider tabular-nums whitespace-nowrap"
    >
      <Moon className="w-3 h-3 shrink-0" />
      <span>{mode}</span>
      {countdown !== null && <span className="text-[#111317] dark:text-white">{countdown}</span>}
    </span>
  );
};