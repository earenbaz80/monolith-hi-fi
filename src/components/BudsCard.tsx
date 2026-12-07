import React from 'react';
import { AlertTriangle, Bluetooth, Loader2 } from 'lucide-react';
import { useI18n } from '../context/LanguageContext';
import type { BudsState } from '../hooks/useBuds';

interface BudsCardProps {
  buds: BudsState;
}

/** One bud or the case: the buds report 0 when the part is not there. */
function BatteryChip({ label, value }: { label: string; value: number | null }) {
  const tone =
    value === null
      ? 'text-neutral-400 dark:text-neutral-500'
      : value <= 20
        ? 'text-[var(--error)]'
        : 'text-[var(--signal)]';
  return (
    <div className="flex-1 min-w-0 rounded-lg border border-black/10 dark:border-white/10 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400 truncate">
        {label}
      </div>
      <div className={`font-mono text-sm font-semibold tabular-nums ${tone}`}>
        {value === null ? '—' : `${value}%`}
      </div>
    </div>
  );
}

/**
 * Battery of a paired pair of Galaxy Buds, read from the control socket.
 *
 * Only the status the buds push is shown: the noise mode they report is kept in
 * the hook, but the command to change it is not wired yet, so the card does not
 * pretend to offer it.
 */
export function BudsCard({ buds }: BudsCardProps) {
  const { t } = useI18n();
  if (!buds.supported) return null;

  const connected = buds.status === 'connected';
  const connecting = buds.status === 'connecting';
  const battery = buds.battery;

  return (
    <div className="py-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 text-xs font-semibold">
          <Bluetooth
            className={`w-3.5 h-3.5 shrink-0 ${
              connected ? 'text-[var(--signal)]' : 'text-neutral-400 dark:text-neutral-500'
            }`}
          />
          <span className="truncate">{buds.deviceName ?? t.settings.budsLabel}</span>
          <span className="text-[11px] font-normal text-neutral-500 dark:text-neutral-400 truncate">
            {connected ? buds.capabilities?.label ?? '' : t.settings.budsDesc}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void (connected ? buds.disconnect() : buds.connect())}
          // Only the key's own attempt disables it: while the launch attempt is
          // on the socket the press still counts, and the hook queues it.
          disabled={buds.manualAttempt}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 shrink-0 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-[var(--signal)]/15 hover:text-[var(--signal)] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-default"
        >
          {connecting && <Loader2 className="w-3 h-3 animate-spin" />}
          {connected ? t.settings.budsDisconnect : t.settings.budsConnect}
        </button>
      </div>

      {connected && (
        <div className="flex items-stretch gap-1.5">
          <BatteryChip label={t.settings.budsLeft} value={battery?.left ?? null} />
          <BatteryChip label={t.settings.budsRight} value={battery?.right ?? null} />
          <BatteryChip label={t.settings.budsCase} value={battery?.caseBattery ?? null} />
        </div>
      )}

      {buds.error === 'not-paired' && (
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{t.settings.budsNotPaired}</p>
      )}
      {buds.error && buds.error !== 'not-paired' && buds.error !== 'permission' && (
        <p className="inline-flex items-start gap-1 text-[11px] text-[var(--error)] break-words">
          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
          <span>{buds.error}</span>
        </p>
      )}
    </div>
  );
}
