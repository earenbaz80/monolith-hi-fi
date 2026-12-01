import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpDown,
  AlertTriangle,
  AudioLines,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  CloudDownload,
  Database,
  FileText,
  FolderMinus,
  FolderPlus,
  FolderSearch,
  ListMusic,
  ListPlus,
  Loader2,
  Pencil,
  Play,
  Search,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Playlist, RecentPlaybackEntry, Track } from '../types/audio';
import { useI18n } from '../context/LanguageContext';
import type { ImportProgress } from '../services/importBatch';
import { formatBytes, storagePressure, type LibraryHealth } from '../services/libraryHealth';
import {
  LIBRARY_QUICK_FILTERS,
  filterLibraryTracks,
  filterTracksByAlbum,
  type AlbumFocus,
  type LibraryQuickFilter,
} from '../services/librarySearch';
import { Translations } from '../i18n/translations';
import { sortLibraryTracks, type LibrarySortKey } from '../utils/librarySort';
import { AmbientGlow } from './AmbientGlow';
import { AutoScrollText } from './AutoScrollText';
import { useVirtualRows, ROW_PITCH } from '../hooks/useVirtualRows';

/** Above this many rows the list renders a window instead of every row. */
const VIRTUALIZE_ABOVE = 80;
const ROW_GAP_ABOVE = 6;

interface LibraryPanelProps {
  tracks: Track[];
  playlists: Playlist[];
  activePlaylistId: string;
  savedPlaylistId: string | null;
  recentHistory: RecentPlaybackEntry[];
  currentTrackId: string;
  isPlaying: boolean;
  /** Ids of the favourited tracks, for the quick filter that shows them. */
  favoriteIds: string[];
  downloadingCoverIds: Set<string>;
  isBatchDownloadingCovers: boolean;
  isBatchDownloadingLyrics: boolean;
  onSelectTrack: (trackId: string) => void;
  onSelectRecentTrack: (trackId: string, resumeAt: number) => void;
  onClearRecentHistory: () => void;
  onSelectPlaylist: (playlistId: string) => void;
  onCreatePlaylist: (
    name: string,
    initialTrackIds?: string[],
    switchToNew?: boolean
  ) => void;
  onRenamePlaylist: (playlistId: string, newName: string) => void;
  onSavePlaylist: (playlistId: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onToggleTrackInPlaylist: (playlistId: string, trackId: string) => void;
  onFilesSelected: (files: FileList) => void;
  onRemoveTrack: (trackId: string) => void;
  onDownloadTrackCover: (trackId: string) => void;
  onDownloadAllMissingCovers: () => void;
  onDownloadAllMissingLyrics: () => void;
  onOpenTrackLyrics: (trackId: string) => void;
  /** Local tracks whose folder permission expired and need a rescan. */
  pendingSourceCount: number;
  /** A linked folder could not be rescanned automatically: ask for access. */
  libraryPermissionPending: boolean;
  /** Files whose bytes changed on disk, waiting for the user to allow a reread. */
  bulkRefreshPendingCount: number;
  onAcceptBulkRefresh: () => void;
  onDismissBulkRefresh: () => void;
  /** Tracks the last scan flagged as missing; they can be dropped in one step. */
  missingTrackCount: number;
  onRemoveMissingTracks: () => void;
  /** Puts the track right after the one playing. */
  onPlayNext: (trackId: string) => void;
  /** Appends the track to the end of the queue. */
  onAddToQueue: (trackId: string) => void;
  /** Asks the library for the stored art of the rows about to render. */
  onRevealCovers?: (trackIds: string[]) => void;
  /** Counts of the failures the import cannot show in place. */
  libraryHealth: LibraryHealth;
  onRefreshLibraryHealth: () => void;
  /** Folder import progress, or null when nothing is being imported. */
  importProgress: ImportProgress | null;
  onCancelImport: () => void;
  onRelinkSources: () => void;
  /** Record a long press on a cover opened; the list shows that album alone. */
  albumFocus: AlbumFocus | null;
  /** Drops the album focus and returns to the whole library. */
  onClearAlbumFocus: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatTotalDuration(list: Track[]): string {
  const totalSec = list.reduce((acc, trk) => acc + (Number.isFinite(trk.duration) ? trk.duration : 0), 0);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRelativeTime(timestamp: number, lib: Translations['lib']): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return lib.now;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lib.minAgo.replace('{n}', String(diffMin));
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return lib.hoursAgo.replace('{n}', String(diffHours));
  const diffDays = Math.floor(diffHours / 24);
  return lib.daysAgo.replace('{n}', String(diffDays));
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  albumFocus,
  onClearAlbumFocus,
  tracks,
  playlists,
  activePlaylistId,
  savedPlaylistId,
  recentHistory,
  currentTrackId,
  isPlaying,
  favoriteIds,
  downloadingCoverIds,
  isBatchDownloadingCovers,
  isBatchDownloadingLyrics,
  onSelectTrack,
  onSelectRecentTrack,
  onClearRecentHistory,
  onSelectPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  onSavePlaylist,
  onDeletePlaylist,
  onToggleTrackInPlaylist,
  onFilesSelected,
  onRemoveTrack,
  onDownloadTrackCover,
  onDownloadAllMissingCovers,
  onDownloadAllMissingLyrics,
  onOpenTrackLyrics,
  onRevealCovers,
  pendingSourceCount,
  libraryPermissionPending,
  bulkRefreshPendingCount,
  onAcceptBulkRefresh,
  onDismissBulkRefresh,
  missingTrackCount,
  onRemoveMissingTracks,
  onPlayNext,
  onAddToQueue,
  libraryHealth,
  onRefreshLibraryHealth,
  importProgress,
  onCancelImport,
  onRelinkSources,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const [renamingPlaylistId, setRenamingPlaylistId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [isOrganizingActivePlaylist, setIsOrganizingActivePlaylist] = useState(false);
  const [confirmDeletePlaylistId, setConfirmDeletePlaylistId] = useState<string | null>(null);
  const [isConfirmingMissingRemoval, setIsConfirmingMissingRemoval] = useState(false);

  const [assigningTrackId, setAssigningTrackId] = useState<string | null>(null);
  const [quickListName, setQuickListName] = useState('');
  const [isRecentExpanded, setIsRecentExpanded] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<LibrarySortKey>('added');
  const [quickFilters, setQuickFilters] = useState<LibraryQuickFilter[]>([]);

  const toggleQuickFilter = (filter: LibraryQuickFilter) => {
    setQuickFilters((prev) =>
      prev.includes(filter) ? prev.filter((item) => item !== filter) : [...prev, filter]
    );
  };

  const shouldReduceMotion = useReducedMotion();
  const healthPressure = libraryHealth.storage
    ? storagePressure(libraryHealth.storage.usage, libraryHealth.storage.quota)
    : null;
  const { t } = useI18n();

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) ?? null,
    [activePlaylistId, playlists]
  );

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    tracks.forEach((t) => map.set(t.id, t));
    return map;
  }, [tracks]);

  // A set, not the array: the filter asks once per row on every keystroke.
  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const resolvedRecentSessions = useMemo(() => {
    return recentHistory
      .map((entry) => {
        const track = trackMap.get(entry.trackId);
        if (!track) return null;
        const container =
          entry.playlistId && entry.playlistId !== 'all'
            ? playlists.find((p) => p.id === entry.playlistId)
            : undefined;
        return { entry, track, containerName: container?.name };
      })
      .filter(
        (
          item
        ): item is { entry: RecentPlaybackEntry; track: Track; containerName: string | undefined } =>
          Boolean(item)
      );
  }, [playlists, recentHistory, trackMap]);

  // Order the library grew in. Used by the "added" sort so a filtered or
  // playlist view still reflects when each track arrived, not its position in
  // the current container.
  const addedOrder = useMemo(() => {
    const order = new Map<string, number>();
    tracks.forEach((trk, index) => order.set(trk.id, index));
    return order;
  }, [tracks]);

  const displayedTracks = useMemo(() => {
    // A jump from a cover narrows everything to that record: the album wins
    // over the active playlist, and the chip in the header is the way back.
    const base = albumFocus
      ? filterTracksByAlbum(tracks, albumFocus)
      : activePlaylist
        ? activePlaylist.trackIds
            .map((id) => trackMap.get(id))
            .filter((t): t is Track => Boolean(t))
        : tracks;

    // The text covers the file name and the folder path as well, and the quick
    // filters answer what the library already knows about each row.
    const filtered = filterLibraryTracks(base, searchQuery, quickFilters, favoriteIdSet);

    // Locale-aware and numeric ("Pista 2" before "Pista 10"); "Most played"
    // ranks by play count and falls back to the most recent playback.
    return sortLibraryTracks(filtered, sortKey, addedOrder);
  }, [
    activePlaylist,
    addedOrder,
    albumFocus,
    favoriteIdSet,
    quickFilters,
    searchQuery,
    sortKey,
    trackMap,
    tracks,
  ]);

  // A 400-track list used to mount 400 rows at once, which blocked the main
  // thread for seconds when the search was cleared. Short lists keep the full
  // render (and its entry animations); long ones render just the window.
  const virtualizeRows = displayedTracks.length > VIRTUALIZE_ABOVE;
  const {
    listRef: trackListRef,
    start: firstVisibleRow,
    end: lastVisibleRow,
  } = useVirtualRows(displayedTracks.length, virtualizeRows);
  // The range comes from a scroll measurement, so it can be stale for a frame
  // while the list changes under it (clearing a search is the worst case).
  // Clamping here guarantees a full window of rows no matter what the last
  // measurement said, so the list can never render itself empty with a huge
  // spacer in front.
  const minWindow = Math.min(displayedTracks.length, 14);
  const windowStart = virtualizeRows
    ? Math.max(0, Math.min(firstVisibleRow, displayedTracks.length - minWindow))
    : 0;
  const windowEnd = virtualizeRows
    ? Math.max(
        windowStart,
        Math.min(Math.max(lastVisibleRow, windowStart + minWindow), displayedTracks.length)
      )
    : displayedTracks.length;
  const visibleTracks = displayedTracks.slice(windowStart, windowEnd);
  const rowsAbovePad =
    windowStart > 0 ? windowStart * ROW_PITCH - ROW_GAP_ABOVE : 0;
  const rowsBelowPad =
    windowEnd < displayedTracks.length
      ? (displayedTracks.length - windowEnd) * ROW_PITCH - ROW_GAP_ABOVE
      : 0;

  // Art is stored, not loaded: the rows in the window ask for theirs and the
  // rest of the library costs nothing.
  useEffect(() => {
    if (!onRevealCovers) return;
    const ids: string[] = [];
    const end = Math.min(windowEnd, displayedTracks.length);
    for (let i = windowStart; i < end; i += 1) {
      const trk = displayedTracks[i];
      if (trk && !trk.coverUrl) ids.push(trk.id);
    }
    if (ids.length > 0) onRevealCovers(ids);
  }, [displayedTracks, onRevealCovers, windowEnd, windowStart]);

  const hasViewFilter = searchQuery.trim().length > 0 || quickFilters.length > 0;
  const missingCoversCount = displayedTracks.filter((t) => !t.coverUrl).length;
  const missingLyricsCount = displayedTracks.filter((t) => !t.lyrics && !t.syncedLyrics).length;

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesSelected(e.dataTransfer.files);
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed, [], true);
    setNewPlaylistName('');
    setIsCreatingPlaylist(false);
    setIsOrganizingActivePlaylist(false);
  };

  const startRename = (playlist: Playlist) => {
    setRenamingPlaylistId(playlist.id);
    setRenameDraft(playlist.name);
    setConfirmDeletePlaylistId(null);
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingPlaylistId) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    onRenamePlaylist(renamingPlaylistId, trimmed);
    setRenamingPlaylistId(null);
    setRenameDraft('');
  };

  const handleSelectContainer = (id: string) => {
    onSelectPlaylist(id);
    setRenamingPlaylistId(null);
    setConfirmDeletePlaylistId(null);
    if (id === 'all') {
      setIsOrganizingActivePlaylist(false);
    }
  };

  const handleQuickCreateFromTrack = (e: React.FormEvent, trackId: string) => {
    e.preventDefault();
    const trimmed = quickListName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed, [trackId], false);
    setQuickListName('');
  };

  return (
    <div
      // On a phone the whole panel scrolls with the sub-view's content area: the
      // header card, the health cards and the toolbar alone are taller than the
      // viewport, so a fixed-height column leaves the list a few pixels high.
      // Desktop has room for the console layout, where only the list scrolls.
      className="flex flex-col lg:h-full"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-black/10 dark:border-white/10">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-[#111317] dark:text-[#F3F4F6]">
            {t.lib.title}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {displayedTracks.length}{' '}
            {displayedTracks.length === 1 ? t.lib.trackSingle : t.lib.trackPlural} ·{' '}
            {formatTotalDuration(displayedTracks)} ·{' '}
            {albumFocus
              ? `${albumFocus.album} · ${albumFocus.artist}`
              : activePlaylist
                ? activePlaylist.name
                : t.lib.fullLibrary}
          </p>
          {/* The record the covers opened. It stays until it is cleared, so the
              short list never reads as a library that lost its tracks. */}
          {albumFocus && (
            <div className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--signal)]/45 bg-[var(--signal)]/10 px-2 py-1">
              <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-[var(--signal)]">
                {t.lib.sortAlbum}
              </span>
              <span className="truncate text-[11px] font-semibold text-[#111317] dark:text-[#F3F4F6]">
                {albumFocus.album}
              </span>
              <span className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                · {albumFocus.artist}
              </span>
              <button
                type="button"
                onClick={onClearAlbumFocus}
                aria-label={`${t.lib.clear}: ${albumFocus.album}`}
                title={`${t.lib.clear}: ${albumFocus.album}`}
                className="ml-0.5 shrink-0 rounded-md p-0.5 text-neutral-500 hover:text-[#111317] dark:text-neutral-400 dark:hover:text-white cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {libraryPermissionPending && pendingSourceCount === 0 && (
            <button
              type="button"
              onClick={onRelinkSources}
              title={t.lib.permissionAction}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--warn)]/12 text-[var(--warn)] border border-[var(--warn)]/40 hover:bg-[var(--warn)]/20 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
            >
              <FolderSearch className="w-3.5 h-3.5" />
              <span>{t.lib.permissionTitle}</span>
            </button>
          )}

          {pendingSourceCount > 0 && (
            <button
              type="button"
              onClick={onRelinkSources}
              title={t.lib.reconnectAction}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--warn)]/12 text-[var(--warn)] border border-[var(--warn)]/40 hover:bg-[var(--warn)]/20 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
            >
              <FolderSearch className="w-3.5 h-3.5" />
              <span>{t.lib.reconnectTitle.replace('{n}', String(pendingSourceCount))}</span>
            </button>
          )}

          {missingTrackCount > 0 &&
            (isConfirmingMissingRemoval ? (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onRemoveMissingTracks();
                    setIsConfirmingMissingRemoval(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--error-solid)] hover:opacity-90 text-white text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.lib.confirm}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsConfirmingMissingRemoval(false)}
                  className="px-3 py-2 rounded-xl bg-white dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 border border-black/15 dark:border-white/15 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                >
                  {t.lib.cancel}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsConfirmingMissingRemoval(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--error)]/10 text-[var(--error)] border border-[var(--error)]/40 hover:bg-[var(--error)]/20 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.lib.missingRemoveAction.replace('{n}', String(missingTrackCount))}</span>
              </button>
            ))}

          {missingCoversCount > 0 && (
            <button
              type="button"
              onClick={onDownloadAllMissingCovers}
              disabled={isBatchDownloadingCovers}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
            >
              {isBatchDownloadingCovers ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5" />
              )}
              <span>
                {isBatchDownloadingCovers
                  ? t.lib.downloading
                  : `${t.lib.completeCovers} (${missingCoversCount})`}
              </span>
            </button>
          )}

          {missingLyricsCount > 0 && (
            <button
              type="button"
              onClick={onDownloadAllMissingLyrics}
              disabled={isBatchDownloadingLyrics}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#23262F] text-[#111317] dark:text-[#F3F4F6] border border-black/15 dark:border-white/15 hover:bg-[#E7E9EF] dark:hover:bg-[#2C303B] disabled:opacity-60 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
            >
              {isBatchDownloadingLyrics ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-[var(--signal)]" />
              )}
              <span>
                {isBatchDownloadingLyrics
                  ? t.lib.downloading
                  : `${t.lib.completeLyrics} (${missingLyricsCount})`}
              </span>
            </button>
          )}

          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#090A0C] dark:bg-[#272B35] hover:bg-[#1E2128] dark:hover:bg-[#333845] text-white text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0">
            <FolderPlus className="w-4 h-4 text-[var(--signal)]" />
            <span>{t.lib.importAudio}</span>
            <input
              type="file"
              accept="audio/*,.lrc"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onFilesSelected(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>
      </div>

      {(healthPressure ||
        libraryHealth.writeFailures > 0 ||
        libraryHealth.estimatedDurations > 0) && (
        <div className="mt-2.5 rounded-xl border border-black/10 dark:border-white/10 px-3 py-2 flex flex-col gap-1">
          {libraryHealth.storage && healthPressure && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-neutral-500 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <Database className="w-3 h-3" />
                {t.lib.healthStorage
                  .replace('{pct}', String(Math.round(healthPressure.ratio * 100)))
                  .replace('{used}', formatBytes(libraryHealth.storage.usage))
                  .replace('{quota}', formatBytes(libraryHealth.storage.quota))}
              </span>
              {healthPressure.level !== 'ok' && (
                <span
                  className={
                    healthPressure.level === 'critical'
                      ? 'font-semibold text-[var(--error)]'
                      : 'font-semibold text-[var(--warn)]'
                  }
                >
                  {healthPressure.level === 'critical'
                    ? t.lib.healthStorageCritical
                    : t.lib.healthStorageHigh}
                </span>
              )}
              <button
                type="button"
                onClick={onRefreshLibraryHealth}
                title={t.lib.healthRefresh}
                aria-label={t.lib.healthRefresh}
                className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
          )}

          {libraryHealth.writeFailures > 0 && (
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--error)]">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              {t.lib.healthWriteFailures.replace('{n}', String(libraryHealth.writeFailures))}
            </div>
          )}

          {libraryHealth.estimatedDurations > 0 && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--warn)]">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              {t.lib.healthEstimatedDuration.replace(
                '{n}',
                String(libraryHealth.estimatedDurations)
              )}
            </div>
          )}
        </div>
      )}

      {bulkRefreshPendingCount > 0 && (
        <div className="mt-2.5 rounded-xl border border-[var(--warn)]/40 bg-[var(--warn)]/10 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--warn)]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {t.lib.bulkRefreshTitle.replace('{n}', String(bulkRefreshPendingCount))}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onAcceptBulkRefresh}
              className="px-2.5 py-1.5 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap"
            >
              {t.lib.bulkRefreshAction}
            </button>
            <button
              type="button"
              onClick={onDismissBulkRefresh}
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#171920] text-neutral-600 dark:text-neutral-300 text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap"
            >
              {t.lib.bulkRefreshDismiss}
            </button>
          </div>
        </div>
      )}

      {importProgress && importProgress.total > 0 && (
        <div className="mt-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white/75 dark:bg-[#23262F]/75 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#111317] dark:text-[#F3F4F6]">
              {t.lib.importProgress
                .replace('{done}', String(importProgress.completed))
                .replace('{total}', String(importProgress.total))}
            </span>
            <button
              type="button"
              onClick={onCancelImport}
              className="px-2.5 py-1.5 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-600 dark:text-neutral-300 hover:text-[var(--error)] text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap shrink-0"
            >
              {t.lib.cancel}
            </button>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={importProgress.total}
            aria-valuenow={importProgress.completed}
            className="mt-2 h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden"
          >
            <div
              className="h-full bg-[var(--signal)] transition-[width] duration-200"
              style={{
                width: `${Math.min(
                  100,
                  Math.round((importProgress.completed / importProgress.total) * 100)
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Multi-Container Playlist Bar */}
      <div className="py-2.5 flex items-center gap-1.5 overflow-x-auto hw-scroll px-1 -mx-1">
        <div className="relative shrink-0">
          <AmbientGlow
            active={activePlaylistId === 'all'}
            intensity="subtle"
            className="rounded-xl"
          />
          <button
            type="button"
            onClick={() => handleSelectContainer('all')}
            className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap shrink-0 ${
              activePlaylistId === 'all'
                ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] shadow-sm'
                : 'bg-white dark:bg-[#23262F] text-neutral-700 dark:text-neutral-300 hover:bg-[#E7E9EF] dark:hover:bg-[#2C303B]'
            }`}
          >
            <ListMusic className="w-3.5 h-3.5" />
            <span>{t.lib.all}</span>
            <span className="font-mono text-[10px] opacity-75">{tracks.length}</span>
          </button>
        </div>

        {playlists.map((pl) => {
          const validCount = pl.trackIds.filter((id) => trackMap.has(id)).length;
          const isActive = pl.id === activePlaylistId;
          return (
            <div key={pl.id} className="relative shrink-0">
              <AmbientGlow
                active={isActive}
                intensity="subtle"
                className="rounded-xl"
              />
              <button
                type="button"
                onClick={() => handleSelectContainer(pl.id)}
                className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] shadow-sm'
                    : 'bg-white dark:bg-[#23262F] text-neutral-700 dark:text-neutral-300 hover:bg-[#E7E9EF] dark:hover:bg-[#2C303B]'
                }`}
              >
                <span className="max-w-[140px] truncate">{pl.name}</span>
                <span className="font-mono text-[10px] opacity-75">{validCount}</span>
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setIsCreatingPlaylist((prev) => !prev);
            setNewPlaylistName('');
          }}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-dashed transition-colors cursor-pointer min-h-[36px] whitespace-nowrap shrink-0 ${
            isCreatingPlaylist
              ? 'border-[var(--signal)] bg-[var(--signal)]/10 text-[var(--signal)]'
              : 'border-black/20 dark:border-white/20 text-[#111317] dark:text-[#F3F4F6] hover:border-[var(--signal)] hover:text-[var(--signal)]'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t.lib.newPlaylist}</span>
        </button>
      </div>

      {/* Inline Create Playlist Form */}
      <AnimatePresence initial={false}>
        {isCreatingPlaylist && (
          <motion.form
            key="create-playlist-form"
            onSubmit={handleCreateSubmit}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="mb-2.5 p-2.5 rounded-xl bg-white dark:bg-[#23262F] border border-black/10 dark:border-white/10 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setIsCreatingPlaylist(false);
                    setNewPlaylistName('');
                  }
                }}
                placeholder={t.lib.newContainerPlaceholder}
                maxLength={48}
                autoFocus
                className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-xs font-medium text-[#111317] dark:text-[#F3F4F6] placeholder:text-neutral-400 focus:outline-none focus:ring-1 focus:ring-[var(--signal)]"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="submit"
                  disabled={!newPlaylistName.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-45 text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t.lib.createAndSave}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingPlaylist(false);
                    setNewPlaylistName('');
                  }}
                  aria-label={t.lib.cancel}
                  className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white text-xs font-semibold transition-colors cursor-pointer min-h-[36px]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Active Custom Playlist Management Toolbar */}
      <AnimatePresence initial={false}>
        {activePlaylist && (
          <motion.div
            key={`toolbar-${activePlaylist.id}`}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="mb-2.5 p-3 rounded-xl bg-white dark:bg-[#23262F] border border-black/10 dark:border-white/10 space-y-2.5"
          >
            {renamingPlaylistId === activePlaylist.id ? (
              <form onSubmit={handleRenameSubmit} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setRenamingPlaylistId(null);
                      setRenameDraft('');
                    }
                  }}
                  placeholder={t.lib.renamePlaceholder}
                  maxLength={48}
                  autoFocus
                  className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] focus:outline-none focus:ring-1 focus:ring-[var(--signal)]"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="submit"
                    disabled={!renameDraft.trim()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-45 text-[var(--signal-ink)] text-xs font-semibold cursor-pointer min-h-[34px] whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t.lib.saveName}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingPlaylistId(null);
                      setRenameDraft('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-600 dark:text-neutral-300 text-xs font-semibold cursor-pointer min-h-[34px] whitespace-nowrap"
                  >
                    {t.lib.cancel}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-bold uppercase tracking-wide text-[#111317] dark:text-[#F3F4F6] truncate">
                      {activePlaylist.name}
                    </span>
                    {savedPlaylistId === activePlaylist.id && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--signal)] shrink-0">
                        <Check className="w-3 h-3" />
                        {t.lib.saved}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.lib.customContainer} · {displayedTracks.length}{' '}
                    {displayedTracks.length === 1 ? t.lib.trackSingle : t.lib.trackPlural}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {displayedTracks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectTrack(displayedTracks[0].id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>{t.lib.play}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setIsOrganizingActivePlaylist((prev) => !prev)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap shrink-0 ${
                      isOrganizingActivePlaylist
                        ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)]'
                        : 'bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-200 hover:bg-[#E2E5EC] dark:hover:bg-[#2C303B]'
                    }`}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    <span>{t.lib.organizeTracks}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => startRename(activePlaylist)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-200 hover:bg-[#E2E5EC] dark:hover:bg-[#2C303B] text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{t.lib.rename}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSavePlaylist(activePlaylist.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-200 hover:bg-[#E2E5EC] dark:hover:bg-[#2C303B] text-[11px] font-semibold transition-colors cursor-pointer min-h-[34px] whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3 h-3 text-[var(--signal)]" />
                    <span>{t.lib.save}</span>
                  </button>

                  {confirmDeletePlaylistId === activePlaylist.id ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onDeletePlaylist(activePlaylist.id);
                          setConfirmDeletePlaylistId(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--error-solid)] hover:opacity-90 text-white text-[11px] font-semibold cursor-pointer min-h-[34px] whitespace-nowrap"
                      >
                        {t.lib.confirm}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePlaylistId(null)}
                        className="px-2 py-1.5 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-600 dark:text-neutral-300 text-[11px] font-semibold cursor-pointer min-h-[34px] whitespace-nowrap"
                      >
                        {t.lib.cancel}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePlaylistId(activePlaylist.id)}
                      aria-label={`${t.lib.deleteListAria} ${activePlaylist.name}`}
                      title={t.lib.deleteListTitle}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#EFF1F5] dark:bg-[#171920] text-neutral-500 dark:text-neutral-400 hover:text-[var(--error)] transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Multi-Track Container Organizer Checklist */}
            <AnimatePresence initial={false}>
              {isOrganizingActivePlaylist && (
                <motion.div
                  key="organize-tracks-drawer"
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="overflow-hidden"
                >
                  <div className="pt-2.5 border-t border-black/10 dark:border-white/10">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        {t.lib.selectTracksFor} «{activePlaylist.name}»
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsOrganizingActivePlaylist(false)}
                        className="text-[11px] font-semibold text-[var(--signal)] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {t.lib.done}
                      </button>
                    </div>
                    <div className="max-h-44 overflow-y-auto hw-scroll space-y-1 pr-1">
                      {tracks.map((trk) => {
                        const included = activePlaylist.trackIds.includes(trk.id);
                        return (
                          <button
                            key={trk.id}
                            type="button"
                            onClick={() => onToggleTrackInPlaylist(activePlaylist.id, trk.id)}
                            className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                              included
                                ? 'bg-[var(--signal)]/12 text-[#111317] dark:text-white'
                                : 'bg-[#EFF1F5]/70 dark:bg-[#171920]/70 text-neutral-600 dark:text-neutral-300 hover:bg-[#E2E5EC] dark:hover:bg-[#1E212B]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                                  included
                                    ? 'bg-[var(--signal)] border-[var(--signal)] text-[var(--signal-ink)]'
                                    : 'border-neutral-400 dark:border-neutral-600'
                                }`}
                              >
                                {included && <Check className="w-3 h-3" />}
                              </span>
                              <span className="font-semibold truncate">{trk.title}</span>
                              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                                {trk.artist}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 shrink-0">
                              {formatDuration(trk.duration)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reproducidas Recientemente Quick-Resume Panel */}
      <div className="mb-2.5 rounded-xl bg-white/75 dark:bg-[#23262F]/75 border border-black/8 dark:border-white/10 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setIsRecentExpanded((prev) => !prev)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
          >
            <Clock3 className="w-3.5 h-3.5 text-[var(--signal)] shrink-0" />
            <span className="font-display text-xs font-bold uppercase tracking-wider text-[#111317] dark:text-[#F3F4F6] truncate">
              {t.lib.recentlyPlayed}
            </span>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono tabular-nums shrink-0">
              · {resolvedRecentSessions.length}
            </span>
            {isRecentExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-neutral-400 group-hover:text-[#111317] dark:group-hover:text-white shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-neutral-400 group-hover:text-[#111317] dark:group-hover:text-white shrink-0" />
            )}
          </button>

          {resolvedRecentSessions.length > 0 && isRecentExpanded && (
            <button
              type="button"
              onClick={onClearRecentHistory}
              className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 hover:text-[var(--signal)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {t.lib.clear}
            </button>
          )}
        </div>

        <AnimatePresence initial={false}>
          {isRecentExpanded && (
            <motion.div
              key="recent-sessions-strip"
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden"
            >
              {resolvedRecentSessions.length === 0 ? (
                <p className="pt-2 text-xs text-neutral-500 dark:text-neutral-400">
                  {t.lib.noRecentSessions}
                </p>
              ) : (
                /* `contain: inline-size` keeps this strip's width out of its
                   ancestors' min-content: seven 224px cards add up to 1624px and
                   that number climbed through every block up to the console card,
                   pushing the deck 346px off screen. */
                <div className="pt-2 pb-1 flex items-stretch gap-2 overflow-x-auto hw-scroll px-1 -mx-1 [contain:inline-size]">
                  {resolvedRecentSessions.map(({ entry, track, containerName }) => {
                    const isCurrent = track.id === currentTrackId;
                    const canResume = entry.resumeAt > 5 && entry.resumeAt < track.duration - 5;
                    return (
                      <div key={entry.trackId} className="relative w-[224px] shrink-0">
                        <AmbientGlow
                          active={isCurrent}
                          pulse={isCurrent && isPlaying}
                          intensity="subtle"
                          className="-inset-0.5 rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => onSelectRecentTrack(track.id, canResume ? entry.resumeAt : 0)}
                          className={`relative z-10 w-full h-full flex items-center gap-2.5 p-2 rounded-xl text-left transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-[#090A0C] text-white dark:ring-1 dark:ring-[var(--signal)]/50'
                              : 'bg-[#EFF1F5] dark:bg-[#171920] hover:bg-[#E2E5EC] dark:hover:bg-[#1E212B] text-[#111317] dark:text-[#F3F4F6]'
                          }`}
                        >
                          <span
                            className={`relative w-9 h-9 rounded-lg overflow-hidden flex items-center justify-center shrink-0 font-mono text-[11px] font-bold ${
                              isCurrent
                                ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                                : 'bg-white dark:bg-[#23262F] text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            {track.coverUrl ? (
                              <>
                                <img
                                  src={track.coverUrl}
                                  alt={`${t.oled.coverAlt} ${track.title}`}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                                {isCurrent && (
                                  <span className="absolute inset-0 bg-black/45 flex items-center justify-center">
                                    {isPlaying ? (
                                      <AudioLines className="w-3.5 h-3.5 text-[var(--signal)]" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5 fill-current text-[var(--signal)]" />
                                    )}
                                  </span>
                                )}
                              </>
                            ) : isCurrent && isPlaying ? (
                              <AudioLines className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current" />
                            )}
                          </span>

                          <span className="block min-w-0 flex-1">
                            <span className="block text-xs font-semibold leading-tight">
                              <AutoScrollText text={track.title} className="w-full" />
                            </span>
                            <span
                              className={`block text-[10.5px] mt-0.5 truncate ${
                                isCurrent
                                  ? 'text-neutral-300'
                                  : 'text-neutral-500 dark:text-neutral-400'
                              }`}
                            >
                              {track.artist}
                              {containerName ? ` · ${containerName}` : ''}
                            </span>
                            <span className="flex items-center gap-1.5 mt-0.5 font-mono text-[10px] tabular-nums">
                              <span
                                className={
                                  isCurrent ? 'text-[var(--signal)]' : 'text-neutral-500 dark:text-neutral-400'
                                }
                              >
                                {isCurrent && isPlaying
                                  ? t.lib.inProgress
                                  : formatRelativeTime(entry.playedAt, t.lib)}
                              </span>
                              {canResume && !isCurrent && (
                                <>
                                  <span aria-hidden="true" className="text-neutral-400">
                                    ·
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 text-[var(--signal-text)] font-semibold">
                                    <RotateCcw className="w-2.5 h-2.5" />
                                    {formatDuration(entry.resumeAt)}
                                  </span>
                                </>
                              )}
                            </span>
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Search + sort: a view over the container, it never reorders the queue */}
      <div className="flex items-center gap-2 pb-2.5">
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.lib.searchPlaceholder}
            aria-label={t.lib.searchPlaceholder}
            className="w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#23262F] pl-9 pr-9 py-2 text-sm text-[#111317] dark:text-[#F3F4F6] placeholder:text-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--signal)]/60 min-h-[40px]"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t.lib.clearSearch}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-neutral-400 hover:text-[var(--signal)] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>
        <label className="inline-flex items-center gap-1.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#23262F] px-2.5 min-h-[40px] shrink-0">
          <ArrowUpDown className="w-3.5 h-3.5 text-[var(--signal)] shrink-0" />
          <span className="sr-only">{t.lib.sortLabel}</span>
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as LibrarySortKey)}
            aria-label={t.lib.sortLabel}
            className="bg-transparent text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] cursor-pointer focus:outline-none [&>option]:bg-white [&>option]:text-[#111317] dark:[&>option]:bg-[#23262F] dark:[&>option]:text-[#F3F4F6]"
          >
            <option value="added">{t.lib.sortAdded}</option>
            <option value="plays">{t.lib.sortPlays}</option>
            <option value="title">{t.lib.sortTitle}</option>
            <option value="artist">{t.lib.sortArtist}</option>
            <option value="album">{t.lib.sortAlbum}</option>
          </select>
        </label>
      </div>

      {/* Quick filters: each one narrows the same view as the search */}
      <div className="flex flex-wrap items-center gap-1.5 pb-2.5">
        {LIBRARY_QUICK_FILTERS.map((filter) => {
          const active = quickFilters.includes(filter);
          const label =
            filter === 'missing'
              ? t.lib.filterMissing
              : filter === 'noCover'
                ? t.lib.filterNoCover
                : filter === 'favorite'
                  ? t.lib.filterFavorite
                  : t.lib.filterNoLyrics;
          return (
            <button
              key={filter}
              type="button"
              onClick={() => toggleQuickFilter(filter)}
              aria-pressed={active}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer min-h-[32px] whitespace-nowrap ${
                active
                  ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                  : 'bg-white dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 border border-black/10 dark:border-white/10 hover:bg-[#E7E9EF] dark:hover:bg-[#2C303B]'
              }`}
            >
              {label}
            </button>
          );
        })}
        {hasViewFilter && (
          <button
            type="button"
            onClick={() => {
              setQuickFilters([]);
              setSearchQuery('');
            }}
            className="ml-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-neutral-500 hover:text-[var(--signal)] transition-colors cursor-pointer"
          >
            {t.lib.filterClear}
          </button>
        )}
      </div>

      {/* Drag & Drop Zone (shown in main library or when dragging files) */}
      {(activePlaylistId === 'all' || isDragging) && (
        <div
          className={`mb-2.5 rounded-xl border border-dashed px-4 py-2.5 flex items-center justify-between gap-3 transition-colors ${
            isDragging
              ? 'border-[var(--signal)] bg-[var(--signal)]/10'
              : 'border-black/15 dark:border-white/15 bg-white/60 dark:bg-[#22252E]/60'
          }`}
        >
          <div className="flex items-center gap-2.5 text-xs text-neutral-600 dark:text-neutral-300">
            <Upload className="w-4 h-4 text-[var(--signal)] shrink-0" />
            <span>
              {t.lib.dropHintBeforeIcon}{' '}
              <ListPlus className="inline w-3.5 h-3.5 text-[var(--signal)] align-text-bottom" />
              {t.lib.dropHintAfterIcon ? ` ${t.lib.dropHintAfterIcon}` : '.'}
            </span>
          </div>
        </div>
      )}

      {/* Track List */}
      <div
        ref={trackListRef}
        // Scroll anchoring would shift the page when rows above the viewport are
        // replaced by the top spacer, and that shift made the window jump to the
        // end of the list. The spacers already keep the height stable.
        style={{ overflowAnchor: 'none' }}
        className="lg:flex-1 lg:overflow-y-auto lg:hw-scroll space-y-1.5 px-1 py-1 -mx-1"
      >
        {displayedTracks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-black/15 dark:border-white/15 bg-white/50 dark:bg-[#23262F]/50 px-5 py-8 text-center space-y-3">
            <p className="text-sm font-semibold text-[#111317] dark:text-[#F3F4F6]">
              {hasViewFilter ? t.lib.noResults : t.lib.emptyContainerTitle}
            </p>
            {!hasViewFilter && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-sm mx-auto">
                {t.lib.emptyContainerDesc}
              </p>
            )}
            {activePlaylist && (
              <button
                type="button"
                onClick={() => setIsOrganizingActivePlaylist(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
              >
                <ListPlus className="w-4 h-4" />
                <span>{t.lib.organizeLibraryTracks}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {rowsAbovePad > 0 && (
              <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsAbovePad }} />
            )}
            <AnimatePresence initial={false}>
            {visibleTracks.map((trk, rowIndex) => {
              const idx = virtualizeRows ? windowStart + rowIndex : rowIndex;
              const isCurrent = trk.id === currentTrackId;
              const isCoverDownloading = downloadingCoverIds.has(trk.id);
              const isAssigning = assigningTrackId === trk.id;

              return (
                <motion.div
                  key={`${activePlaylistId}-${trk.id}`}
                  layout={!shouldReduceMotion ? 'position' : false}
                  initial={
                    shouldReduceMotion
                      ? { opacity: 1 }
                      : { opacity: 0, y: 8, scale: 0.985 }
                  }
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={
                    // A row leaving the window must not linger animating out.
                    virtualizeRows
                      ? { opacity: 0, transition: { duration: 0 } }
                      : shouldReduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: -6, scale: 0.98 }
                  }
                  transition={{
                    duration: 0.18,
                    delay: Math.min(idx * 0.025, 0.12),
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  className="library-row relative"
                >
                  {/* Only the playing row glows: mounting a motion gradient per
                      row made a 400-track list pay for 400 invisible layers. */}
                  {isCurrent && (
                    <AmbientGlow
                      active
                      pulse={isPlaying}
                      intensity="medium"
                      className="-inset-0.5 rounded-xl"
                    />
                  )}
                  <div
                    className={`relative z-10 group rounded-xl transition-colors ${
                      isCurrent
                        ? 'bg-[#090A0C] text-white dark:ring-1 dark:ring-[var(--signal)]/50'
                        : 'bg-white dark:bg-[#23262F] hover:bg-[#E7E9EF] dark:hover:bg-[#2C303B] text-[#111317] dark:text-[#F3F4F6]'
                    }`}
                  >
                  <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectTrack(trk.id)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div
                        className={`relative w-10 h-10 rounded-lg overflow-hidden flex items-center justify-center font-mono text-xs font-bold shrink-0 transition-colors ${
                          isCurrent
                            ? 'bg-[var(--signal)] text-[var(--signal-ink)] ring-2 ring-[var(--signal)]'
                            : 'bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-300'
                        }`}
                      >
                        {trk.coverUrl ? (
                          <>
                            <img
                              src={trk.coverUrl}
                              alt={`${t.oled.coverAlt} ${trk.title}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            {isCurrent && (
                              <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                                {isPlaying ? (
                                  <AudioLines className="w-4 h-4 text-[var(--signal)]" />
                                ) : (
                                  <Play className="w-4 h-4 fill-current text-[var(--signal)]" />
                                )}
                              </div>
                            )}
                          </>
                        ) : isCurrent && isPlaying ? (
                          <AudioLines className="w-4 h-4" />
                        ) : isCurrent ? (
                          <Play className="w-4 h-4 fill-current" />
                        ) : (
                          trk.indexLabel
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-sm leading-tight">
                          <AutoScrollText text={trk.title} className="w-full" />
                        </div>
                        <div
                          className={`text-xs mt-0.5 flex items-center gap-1.5 min-w-0 ${
                            isCurrent ? 'text-neutral-300' : 'text-neutral-500 dark:text-neutral-400'
                          }`}
                        >
                          <AutoScrollText
                            text={`${trk.artist} · ${trk.album}`}
                            className="min-w-0"
                          />
                          <span aria-hidden="true" className="shrink-0">
                            ·
                          </span>
                          <span className="font-mono text-[10px] shrink-0">
                            {trk.format} {trk.sampleRate}
                          </span>
                          {trk.sourceMissing && (
                            <span
                              title={t.lib.missingBadgeHint}
                              className="shrink-0 font-mono text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-[var(--warn)]/50 bg-[var(--warn)]/10 text-[var(--warn)]"
                            >
                              {t.lib.missingBadge}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {!trk.coverUrl && (
                        <button
                          type="button"
                          onClick={() => onDownloadTrackCover(trk.id)}
                          disabled={isCoverDownloading}
                          title={t.lib.downloadCoverInternet}
                          aria-label={`${t.lib.downloadCoverInternet}: ${trk.title}`}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            isCurrent
                              ? 'text-[var(--signal)] hover:bg-white/10'
                              : 'text-[var(--signal)] hover:bg-[var(--signal)]/10'
                          }`}
                        >
                          {isCoverDownloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CloudDownload className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onOpenTrackLyrics(trk.id)}
                        title={t.lib.viewOrSearchLyrics}
                        aria-label={`${t.lib.viewOrSearchLyrics}: ${trk.title}`}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          isCurrent
                            ? 'text-neutral-300 hover:text-white hover:bg-white/10'
                            : 'text-neutral-400 hover:text-[#111317] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAssigningTrackId((prev) => (prev === trk.id ? null : trk.id));
                          setQuickListName('');
                        }}
                        title={t.lib.organizeInLists}
                        aria-label={`${t.lib.organizeInLists}: ${trk.title}`}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          isAssigning
                            ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                            : isCurrent
                              ? 'text-neutral-300 hover:text-white hover:bg-white/10'
                              : 'text-neutral-400 hover:text-[#111317] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <ListPlus className="w-3.5 h-3.5" />
                      </button>

                      <span
                        className={`font-mono text-xs tabular-nums ml-0.5 ${
                          isCurrent ? 'text-[var(--signal)]' : 'text-neutral-500 dark:text-neutral-400'
                        }`}
                      >
                        {formatDuration(trk.duration)}
                      </span>

                      {activePlaylist ? (
                        <button
                          type="button"
                          onClick={() => onToggleTrackInPlaylist(activePlaylist.id, trk.id)}
                          title={`${t.lib.removeFromList} ${activePlaylist.name}`}
                          aria-label={`${t.lib.removeFromList} ${activePlaylist.name}: ${trk.title}`}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            isCurrent
                              ? 'text-neutral-400 hover:text-white hover:bg-white/10'
                              : 'text-neutral-400 hover:text-[var(--error)] hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                        >
                          <FolderMinus className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        trk.sourceType === 'file' && (
                          <button
                            type="button"
                            onClick={() => onRemoveTrack(trk.id)}
                            aria-label={`${t.lib.removeTrack} ${trk.title}`}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              isCurrent
                                ? 'text-neutral-400 hover:text-white hover:bg-white/10'
                                : 'text-neutral-400 hover:text-[var(--error)] hover:bg-black/5 dark:hover:bg-white/10'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {/* Per-Track Container Assignment Strip */}
                  <AnimatePresence initial={false}>
                    {isAssigning && (
                      <motion.div
                        key={`assign-${trk.id}`}
                        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div
                          className={`px-3 pb-2.5 pt-2 border-t space-y-2 ${
                            isCurrent
                              ? 'border-white/10'
                              : 'border-black/10 dark:border-white/10'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onPlayNext(trk.id)}
                              title={t.lib.playNext}
                              aria-label={`${t.lib.playNext}: ${trk.title}`}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                isCurrent
                                  ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                                  : 'bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-300 hover:bg-[#E2E5EC] dark:hover:bg-[#2C303B]'
                              }`}
                            >
                              <Play className="w-3 h-3" />
                              <span>{t.lib.playNext}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onAddToQueue(trk.id)}
                              title={t.lib.addToQueue}
                              aria-label={`${t.lib.addToQueue}: ${trk.title}`}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                isCurrent
                                  ? 'bg-white/10 text-neutral-200 hover:bg-white/20'
                                  : 'bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-300 hover:bg-[#E2E5EC] dark:hover:bg-[#2C303B]'
                              }`}
                            >
                              <ListPlus className="w-3 h-3" />
                              <span>{t.lib.addToQueue}</span>
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[11px] font-semibold ${
                                isCurrent
                                  ? 'text-neutral-300'
                                  : 'text-neutral-600 dark:text-neutral-300'
                              }`}
                            >
                              {t.lib.containersForTrack}
                            </span>
                            <button
                              type="button"
                              onClick={() => setAssigningTrackId(null)}
                              aria-label={t.lib.closeListSelector}
                              className={`p-1 rounded-md cursor-pointer ${
                                isCurrent
                                  ? 'text-neutral-400 hover:text-white'
                                  : 'text-neutral-400 hover:text-[#111317] dark:hover:text-white'
                              }`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {playlists.length === 0 ? (
                              <span
                                className={`text-[11px] ${
                                  isCurrent
                                    ? 'text-neutral-400'
                                    : 'text-neutral-500 dark:text-neutral-400'
                                }`}
                              >
                                {t.lib.noPlaylistsYet}
                              </span>
                            ) : (
                              playlists.map((pl) => {
                                const inList = pl.trackIds.includes(trk.id);
                                return (
                                  <button
                                    key={pl.id}
                                    type="button"
                                    onClick={() => onToggleTrackInPlaylist(pl.id, trk.id)}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                      inList
                                        ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                                        : isCurrent
                                          ? 'bg-white/10 text-neutral-200 hover:bg-white/20'
                                          : 'bg-[#EFF1F5] dark:bg-[#171920] text-neutral-700 dark:text-neutral-300 hover:bg-[#E2E5EC] dark:hover:bg-[#2C303B]'
                                    }`}
                                  >
                                    {inList ? (
                                      <Check className="w-3 h-3" />
                                    ) : (
                                      <Plus className="w-3 h-3 opacity-70" />
                                    )}
                                    <span className="max-w-[140px] truncate">{pl.name}</span>
                                  </button>
                                );
                              })
                            )}
                          </div>

                          <form
                            onSubmit={(e) => handleQuickCreateFromTrack(e, trk.id)}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              value={quickListName}
                              onChange={(e) => setQuickListName(e.target.value)}
                              placeholder={t.lib.newListWithTrackPlaceholder}
                              maxLength={48}
                              className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-[11px] focus:outline-none focus:ring-1 focus:ring-[var(--signal)] ${
                                isCurrent
                                  ? 'bg-white/10 text-white placeholder:text-neutral-400'
                                  : 'bg-[#EFF1F5] dark:bg-[#171920] text-[#111317] dark:text-[#F3F4F6] placeholder:text-neutral-400'
                              }`}
                            />
                            <button
                              type="submit"
                              disabled={!quickListName.trim()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-45 text-[var(--signal-ink)] text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{t.lib.create}</span>
                            </button>
                          </form>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  </div>
                </motion.div>
              );
            })}
            </AnimatePresence>
            {rowsBelowPad > 0 && (
              <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsBelowPad }} />
            )}
          </>
        )}
      </div>
    </div>
  );
};
