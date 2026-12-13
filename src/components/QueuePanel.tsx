import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, ListOrdered, X } from 'lucide-react';
import { useI18n } from '../context/LanguageContext';
import type { Track } from '../types/audio';
import { formatTime } from '../utils/formatTime';
import type { SleepTimerChoice } from '../utils/sleepTimer';
import { SleepTimerBadge } from './SleepTimerBadge';
import { useVirtualRows } from '../hooks/useVirtualRows';

/** Above this many rows the queue renders a window instead of every row. */
const QUEUE_VIRTUALIZE_ABOVE = 60;

interface QueuePanelProps {
  isOpen: boolean;
  onClose: () => void;
  /** True when the sheet fills the right pane instead of the whole window. */
  paneMode?: boolean;
  queue: Track[];
  currentTrackId: string;
  isPlaying: boolean;
  onSelectTrack: (trackId: string) => void;
  /** Row indices: the queue is a value, the panel never rebuilds it itself. */
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  /** The sheet covers the deck, so the armed timer repeats in its header. */
  sleepTimer: SleepTimerChoice;
  sleepTimerStartedAt: number | null;
}

/**
 * The queue as a list instead of a number: what plays next, in order, with the
 * two edits a queue needs (move, remove). Removing the row that is playing is
 * disabled on purpose — it would leave the deck playing a track the queue no
 * longer contains.
 *
 * A row can be dragged onto another one, but the up/down buttons stay: they are
 * the keyboard and touch path, and dragging is pointer sugar over the same
 * `onMove(from, to)` the buttons call. Nothing here reorders the queue itself;
 * the index pair leaves through `onMove` like every other edit.
 */
export const QueuePanel: React.FC<QueuePanelProps> = ({
  isOpen,
  onClose,
  paneMode = false,
  queue,
  currentTrackId,
  isPlaying,
  onSelectTrack,
  onMove,
  onRemove,
  sleepTimer,
  sleepTimerStartedAt,
}) => {
  const { t } = useI18n();
  /** Row under the pointer's drag, and the row it would land on. */
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const clearDrag = () => {
    setDragIndex(null);
    setDropIndex(null);
  };

  const handleDragStart = (event: React.DragEvent<HTMLLIElement>, index: number) => {
    setDragIndex(index);
    setDropIndex(index);
    event.dataTransfer.effectAllowed = 'move';
    // A payload is what makes a drag start at all in some browsers.
    event.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (event: React.DragEvent<HTMLLIElement>, index: number) => {
    if (dragIndex === null) return;
    // Without preventDefault the row is not a drop target.
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (index !== dropIndex) setDropIndex(index);
  };

  const handleDrop = (event: React.DragEvent<HTMLLIElement>, index: number) => {
    event.preventDefault();
    // The dragged index travels in the payload; the row must still exist.
    const carried = Number(event.dataTransfer.getData('text/plain'));
    const from =
      Number.isInteger(carried) && carried >= 0 && carried < queue.length
        ? carried
        : dragIndex;
    clearDrag();
    if (from === null || from === index) return;
    onMove(from, index);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // The queue can hold the whole library: mounting thirteen thousand rows with
  // their buttons is what made the sheet take seconds to open. Only the rows
  // around the viewport are mounted, and the spacers keep the scroll height.
  const virtualize = queue.length > QUEUE_VIRTUALIZE_ABOVE;
  const {
    listRef: queueListRef,
    start: firstRow,
    end: lastRow,
    pitch: rowPitch,
    gap: rowGap,
  } = useVirtualRows(queue.length, virtualize);
  const rowsAbovePad = firstRow > 0 ? firstRow * rowPitch - rowGap : 0;
  const rowsBelowPad = lastRow < queue.length ? (queue.length - lastRow) * rowPitch - rowGap : 0;
  const visibleQueue = virtualize ? queue.slice(firstRow, lastRow) : queue;

  if (!isOpen) return null;

  return (
    // On a phone the sheet is bottom-anchored, so it has to stop above the
    // function dock: at `inset-0` it covered the tab bar and the way back out.
    // The navigation bar's strip counts too, since the dock is pushed up by it.
    // A landscape phone is 734px wide and still draws that dock, so the full
    // scrim starts at `lg`, where the desktop layout has no tab bar to reach.
    <div
      className={
        paneMode
          ? 'absolute inset-0 z-30 flex items-stretch justify-stretch bg-black/40 p-0'
          : 'fixed inset-x-0 top-0 bottom-[calc(var(--app-dock-h)+var(--app-inset-bottom,0px))] z-[60] flex items-end justify-center bg-black/50 p-0'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.lib.queueTitle}
        className={`w-full flex flex-col overflow-hidden bg-[#F2F3F5] dark:bg-[#191B22] border border-black/10 dark:border-white/10 ${
          paneMode
            ? 'h-full max-h-none rounded-none border-0'
            : 'max-h-[80dvh] rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.45)]'
        }`}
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
          <div className="flex items-center gap-2 shrink-0">
            <SleepTimerBadge choice={sleepTimer} startedAt={sleepTimerStartedAt} />
            <button
              type="button"
              onClick={onClose}
              aria-label={t.lib.queueClose}
              className="p-1.5 rounded-lg text-neutral-500 hover:text-[#111317] dark:text-neutral-400 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="overflow-y-auto min-h-0" ref={queueListRef}>
          {queue.length === 0 ? (
            <p className="px-4 py-6 text-xs text-neutral-500 dark:text-neutral-400">
              {t.lib.queueEmpty}
            </p>
          ) : (
            <>
              {rowsAbovePad > 0 && (
                <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsAbovePad }} />
              )}
            <ul className="divide-y divide-black/5 dark:divide-white/10">
              {visibleQueue.map((track, offset) => {
                const index = virtualize ? firstRow + offset : offset;
                const isCurrent = track.id === currentTrackId;
                return (
                  <li
                    key={`${track.id}-${index}`}
                    data-row-index={index}
                    className={`flex items-center gap-2 px-3 py-2 cursor-grab active:cursor-grabbing ${
                      isCurrent
                        ? 'bg-[#090A0C] text-white'
                        : 'text-[#111317] dark:text-[#F3F4F6]'
                    } ${dragIndex === index ? 'opacity-50' : ''} ${
                      dropIndex === index && dragIndex !== null && dragIndex !== index
                        ? 'ring-2 ring-inset ring-[var(--signal)]'
                        : ''
                    }`}
                    draggable
                    onDragStart={(event) => handleDragStart(event, index)}
                    onDragOver={(event) => handleDragOver(event, index)}
                    onDrop={(event) => handleDrop(event, index)}
                    onDragEnd={clearDrag}
                  >
                    <GripVertical
                      aria-hidden="true"
                      className={`w-3.5 h-3.5 shrink-0 ${isCurrent ? 'opacity-60' : 'opacity-35'}`}
                    />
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
                      className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-md text-neutral-400 hover:text-[var(--signal)] disabled:opacity-25 disabled:hover:text-neutral-400 transition-colors cursor-pointer"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(index, index + 1)}
                      disabled={index === queue.length - 1}
                      aria-label={`${t.lib.queueMoveDown}: ${track.title}`}
                      className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-md text-neutral-400 hover:text-[var(--signal)] disabled:opacity-25 disabled:hover:text-neutral-400 transition-colors cursor-pointer"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(index)}
                      disabled={isCurrent}
                      aria-label={`${t.lib.queueRemove}: ${track.title}`}
                      className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-md text-neutral-400 hover:text-[var(--error)] disabled:opacity-25 disabled:hover:text-neutral-400 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
              {rowsBelowPad > 0 && (
                <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsBelowPad }} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
