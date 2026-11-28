import React, { useEffect } from 'react';
import { ChevronDown, ChevronUp, ListOrdered, X } from 'lucide-react';
import { useI18n } from '../context/LanguageContext';
import type { Track } from '../types/audio';
import { formatTime } from '../utils/formatTime';

interface QueuePanelProps {
  isOpen: boolean;
  onClose: () => void;
  queue: Track[];
  currentTrackId: string;
  isPlaying: boolean;
  onSelectTrack: (trackId: string) => void;
  /** Row indices: the queue is a value, the panel never rebuilds it itself. */
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}

/**
 * The queue as a list instead of a number: what plays next, in order, with the
 * two edits a queue needs (move, remove). Removing the row that is playing is
 * disabled on purpose — it would leave the deck playing a track the queue no
 * longer contains.
 */
export const QueuePanel: React.FC<QueuePanelProps> = ({
  isOpen,
  onClose,
  queue,
  currentTrackId,
  isPlaying,
  onSelectTrack,
  onMove,
  onRemove,
}) => {
  const { t } = useI18n();

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.lib.queueTitle}
        className="w-full sm:max-w-lg max-h-[80dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-[#F2F3F5] dark:bg-[#191B22] border border-black/10 dark:border-white/10 shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
      >
        <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-black/10 dark:border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ListOrdered className="w-4 h-4 text-[var(--signal)] shrink-0" />
            <h2 className="font-display text-sm font-bold uppercase tracking-wide truncate">
              {t.lib.queueTitle}
            </h2>
            <span className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums">
              {queue.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.lib.queueClose}
            className="p-1.5 rounded-lg text-neutral-500 hover:text-[#111317] dark:text-neutral-400 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="overflow-y-auto min-h-0">
          {queue.length === 0 ? (
            <p className="px-4 py-6 text-xs text-neutral-500 dark:text-neutral-400">
              {t.lib.queueEmpty}
            </p>
          ) : (
            <ul className="divide-y divide-black/5 dark:divide-white/10">
              {queue.map((track, index) => {
                const isCurrent = track.id === currentTrackId;
                return (
                  <li
                    key={`${track.id}-${index}`}
                    className={`flex items-center gap-2 px-3 py-2 ${
                      isCurrent
                        ? 'bg-[#090A0C] text-white'
                        : 'text-[#111317] dark:text-[#F3F4F6]'
                    }`}
                  >
                    <span
                      className={`w-5 shrink-0 text-right font-mono text-[10px] tabular-nums ${
                        isCurrent ? 'text-[var(--signal)]' : 'text-neutral-500 dark:text-neutral-400'
                      }`}
                    >
                      {index + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectTrack(track.id)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span className="block text-xs font-semibold truncate">{track.title}</span>
                      <span className="block text-[10px] truncate opacity-70">
                        {track.artist}
                        {isCurrent ? ` · ${isPlaying ? t.lib.inProgress : ''}` : ''}
                      </span>
                    </button>
                    <span className="font-mono text-[10px] tabular-nums opacity-60 shrink-0">
                      {formatTime(track.duration)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onMove(index, index - 1)}
                      disabled={index === 0}
                      aria-label={`${t.lib.queueMoveUp}: ${track.title}`}
                      className="p-1 rounded-md text-neutral-400 hover:text-[var(--signal)] disabled:opacity-25 disabled:hover:text-neutral-400 transition-colors cursor-pointer"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(index, index + 1)}
                      disabled={index === queue.length - 1}
                      aria-label={`${t.lib.queueMoveDown}: ${track.title}`}
                      className="p-1 rounded-md text-neutral-400 hover:text-[var(--signal)] disabled:opacity-25 disabled:hover:text-neutral-400 transition-colors cursor-pointer"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(index)}
                      disabled={isCurrent}
                      aria-label={`${t.lib.queueRemove}: ${track.title}`}
                      className="p-1 rounded-md text-neutral-400 hover:text-red-500 disabled:opacity-25 disabled:hover:text-neutral-400 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
