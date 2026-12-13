import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpDown,
  AudioLines,
  Check,
  ChevronDown,
  ChevronUp,
  Disc3,
  Clock3,
  CloudDownload,
  FileAudio,
  FileText,
  Folder,
  FolderMinus,
  FolderPlus,
  ListMusic,
  ListPlus,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Plus,
  RotateCcw,
  Save,
  Shuffle,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  User,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Playlist, RecentPlaybackEntry, Track } from '../types/audio';
import { useI18n } from '../context/LanguageContext';
import type { ImportProgress } from '../services/importBatch';
import type { CoverActionResult, CoverScope } from '../utils/coverUndo';
import type { AlbumCoverLayout } from '../utils/albumCoverLayout';
import {
  LIBRARY_QUICK_FILTERS,
  filterLibraryTracks,
  filterTracksByAlbum,
  type AlbumFocus,
  type LibraryQuickFilter,
} from '../services/librarySearch';
import { Translations } from '../i18n/translations';
import { sortLibraryTracks, type LibrarySortKey } from '../utils/librarySort';
import { buildLibraryIndex, type LibraryIndexSection } from '../utils/libraryIndex';
import {
  LIBRARY_VIEWS,
  groupTracksByAlbum,
  groupTracksByArtist,
  groupTracksByFolder,
  groupTracksByGenre,
  type LibraryGroup,
  type LibraryView,
} from '../utils/libraryGroups';
import { supportsDirectoryPicker } from '../services/libraryFolderScanner';
import { safFolderAvailable } from '../services/nativeSafFolder';
import { AmbientGlow } from './AmbientGlow';
import { AutoScrollText } from './AutoScrollText';
import { useVirtualRows } from '../hooks/useVirtualRows';

/** Above this many rows the list renders a window instead of every row. */
const VIRTUALIZE_ABOVE = 80;
/** Grid rows above this many are windowed too. */
const GRID_VIRTUALIZE_ABOVE = 4;
/** Narrowest card, matching the old `auto-fill` track of the grid. */
const GRID_MIN_CARD = 136;
const GRID_GAP = 12;

/** Last tab the library was left on, so reopening it does not start over. */
const VIEW_STORAGE_KEY = 'monolith-library-view-v1';

function loadInitialView(): LibraryView {
  try {
    const saved = localStorage.getItem(VIEW_STORAGE_KEY);
    return LIBRARY_VIEWS.find((view) => view === saved) ?? 'songs';
  } catch {
    return 'songs';
  }
}

/** Fallback art of a card whose tracks have none; songs never reach the grid. */
const VIEW_ICONS: Record<LibraryView, LucideIcon> = {
  songs: ListMusic,
  albums: Disc3,
  artists: User,
  genres: Tag,
  folders: Folder,
};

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
  /** Why a cover lookup failed, keyed by track: the row reports it in place. */
  coverErrors: Record<string, string>;
  onSelectTrack: (trackId: string) => void;
  /** The track and the transport, drawn inside the library's own bar. */
  topBar?: React.ReactNode;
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
  /** Opens the system folder picker; the grant is scanned right after. */
  onAddLibraryFolder: () => void;
  onRemoveTrack: (trackId: string) => void;
  onDownloadTrackCover: (trackId: string) => void;
  /** Looks up a different cover for a track whose art is the wrong one. */
  onReplaceTrackCover: (trackId: string) => void;
  /** Puts the picture the file itself carries back, on one row or its record. */
  onRestoreFileCover: (trackId: string, scope: CoverScope) => Promise<CoverActionResult>;
  /** Swaps a row back to the picture it showed before its last change. */
  onUndoCoverChange: (trackId: string, scope: CoverScope) => Promise<CoverActionResult>;
  /**
   * How the album of this track groups its cover, read from its files. The menu
   * shows it, so a change of behaviour is visible before an action runs.
   */
  onAlbumCoverLayout?: (track: Track) => Promise<AlbumCoverLayout>;
  onOpenTrackLyrics: (trackId: string) => void;
  /** Puts the track right after the one playing. */
  onPlayNext: (trackId: string) => void;
  /** Appends the track to the end of the queue. */
  onAddToQueue: (trackId: string) => void;
  /** Appends a whole record to the queue in one edit. */
  onAddTracksToQueue?: (trackIds: string[]) => void;
  /** Starts a card with shuffle on. */
  onShuffleGroup?: (trackId: string) => void;
  /** Asks the library for the stored art of the rows about to render. */
  onRevealCovers?: (trackIds: string[]) => void;
  /** Folder import progress, or null when nothing is being imported. */
  importProgress: ImportProgress | null;
  onCancelImport: () => void;
  /** Record a long press on a cover opened; the list shows that album alone. */
  albumFocus: AlbumFocus | null;
  /** Drops the album focus and returns to the whole library. */
  onClearAlbumFocus: () => void;
}

/**
 * Same answer Settings gives: a folder picker exists on the web and, through
 * SAF, on Android. Where there is none (a native shell without the plugin) the
 * library can only offer songs, and the copy has to say so.
 */
const FOLDER_PICKER_USABLE =
  supportsDirectoryPicker(Capacitor.getPlatform()) || safFolderAvailable();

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
  coverErrors,
  onSelectTrack,
  topBar,
  onSelectRecentTrack,
  onClearRecentHistory,
  onSelectPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  onSavePlaylist,
  onDeletePlaylist,
  onToggleTrackInPlaylist,
  onFilesSelected,
  onAddLibraryFolder,
  onRemoveTrack,
  onDownloadTrackCover,
  onReplaceTrackCover,
  onRestoreFileCover,
  onUndoCoverChange,
  onAlbumCoverLayout,
  onOpenTrackLyrics,
  onRevealCovers,
  onPlayNext,
  onAddToQueue,
  onAddTracksToQueue,
  onShuffleGroup,
  importProgress,
  onCancelImport,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const [renamingPlaylistId, setRenamingPlaylistId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [isOrganizingActivePlaylist, setIsOrganizingActivePlaylist] = useState(false);
  const [confirmDeletePlaylistId, setConfirmDeletePlaylistId] = useState<string | null>(null);

  const [assigningTrackId, setAssigningTrackId] = useState<string | null>(null);
  /** The row whose cover menu is open, and what the last action answered. */
  const [coverMenuTrackId, setCoverMenuTrackId] = useState<string | null>(null);
  const [coverMenuNotice, setCoverMenuNotice] = useState<string | null>(null);
  /** What the app decided about the album of the open menu, once its files told. */
  const [coverMenuLayout, setCoverMenuLayout] = useState<AlbumCoverLayout | null>(null);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  // The menu says how the album was grouped, so the app's reading of a
  // compilation is not invisible. It comes from the files, so it arrives a
  // moment after the menu opens.
  useEffect(() => {
    if (!coverMenuTrackId || !onAlbumCoverLayout) {
      setCoverMenuLayout(null);
      return;
    }
    const target = tracksRef.current.find((entry) => entry.id === coverMenuTrackId);
    if (!target) return;
    let cancelled = false;
    void onAlbumCoverLayout(target)
      .then((layout) => {
        if (!cancelled) setCoverMenuLayout(layout);
      })
      .catch(() => {
        if (!cancelled) setCoverMenuLayout(null);
      });
    return () => {
      cancelled = true;
    };
  }, [coverMenuTrackId, onAlbumCoverLayout]);
  const [coverMenuBusy, setCoverMenuBusy] = useState(false);
  const [quickListName, setQuickListName] = useState('');
  const [isRecentExpanded, setIsRecentExpanded] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<LibrarySortKey>('added');
  const [quickFilters, setQuickFilters] = useState<LibraryQuickFilter[]>([]);
  // The filters live behind one button: their row took 60 px off every screen.
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Scrolling down gives the rows the chrome above them; scrolling up brings
  // it back. The list is the only thing that scrolls, so the rule lives there.
  const [chromeHidden, setChromeHidden] = useState(false);
  const lastListScrollRef = useRef(0);
  const handleListScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const top = event.currentTarget.scrollTop;
    const last = lastListScrollRef.current;
    lastListScrollRef.current = top;
    if (top <= 8) {
      if (chromeHidden) setChromeHidden(false);
      return;
    }
    const delta = top - last;
    if (delta > 6 && top > 48) {
      if (!chromeHidden) setChromeHidden(true);
    } else if (delta < -6 && chromeHidden) {
      setChromeHidden(false);
    }
  };

  // Poweramp-style views: songs as rows, or cards of records, artists, genres
  // and folders. A card opens its tracks in place; the header chip goes back.
  const [viewMode, setViewMode] = useState<LibraryView>(loadInitialView);
  const [selectedGroup, setSelectedGroup] = useState<LibraryGroup | null>(null);

  // A list that changes view under the same scroll box would otherwise keep the
  // chrome hidden from the last list: the bar holds the way back to it.
  useEffect(() => {
    setChromeHidden(false);
    lastListScrollRef.current = 0;
  }, [viewMode, selectedGroup]);

  // A long press on a card opens its actions, so a record can start playing
  // without opening the list first. The press is cancelled by a scroll, so
  // dragging the grid never opens it.
  const [cardActionsGroup, setCardActionsGroup] = useState<LibraryGroup | null>(null);
  const cardHoldTimerRef = useRef<number | null>(null);
  const cardHoldFiredRef = useRef(false);
  const cardHoldStartRef = useRef({ x: 0, y: 0 });

  // Only the cards on screen ask for art. The grid mounts every card, and
  // asking for the whole library at once is thousands of stored pictures: on a
  // 13k-track phone that ended in an out-of-memory crash.
  const groupCardRefs = useRef(new Map<string, HTMLButtonElement>());
  const groupObserverRef = useRef<IntersectionObserver | null>(null);
  const [visibleGroupKeys, setVisibleGroupKeys] = useState<ReadonlySet<string>>(
    () => new Set<string>()
  );
  // Columns come from the scroller's width, so the grid can split into rows
  // and the row window stays exact at every panel width.
  const [gridColumns, setGridColumns] = useState(2);
  const listBoxRef = useRef<HTMLDivElement | null>(null);

  const toggleQuickFilter = (filter: LibraryQuickFilter) => {
    setQuickFilters((prev) =>
      prev.includes(filter) ? prev.filter((item) => item !== filter) : [...prev, filter]
    );
  };

  const shouldReduceMotion = useReducedMotion();
  const { t } = useI18n();

  const viewLabels: Record<LibraryView, string> = {
    songs: t.lib.viewSongs,
    albums: t.lib.viewAlbums,
    artists: t.lib.viewArtists,
    genres: t.lib.viewGenres,
    folders: t.lib.viewFolders,
  };
  const unknownName: Record<LibraryView, string> = {
    songs: '',
    albums: t.lib.unknownAlbum,
    artists: t.lib.unknownArtist,
    genres: t.lib.unknownGenre,
    folders: t.lib.unknownFolder,
  };
  const groupLabel = (group: LibraryGroup) => group.name || unknownName[viewMode];
  const GroupIcon = VIEW_ICONS[viewMode];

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

  const clearCardHold = useCallback(() => {
    if (cardHoldTimerRef.current !== null) {
      window.clearTimeout(cardHoldTimerRef.current);
      cardHoldTimerRef.current = null;
    }
  }, []);

  // The timer must not outlive the card that started it.
  useEffect(() => clearCardHold, [clearCardHold]);

  const startCardHold = useCallback(
    (group: LibraryGroup, x: number, y: number) => {
      clearCardHold();
      cardHoldFiredRef.current = false;
      cardHoldStartRef.current = { x, y };
      cardHoldTimerRef.current = window.setTimeout(() => {
        cardHoldTimerRef.current = null;
        cardHoldFiredRef.current = true;
        setCardActionsGroup(group);
      }, 450);
    },
    [clearCardHold]
  );

  const closeCardActions = useCallback(() => {
    // The next tap must be a tap again, even when the menu was closed by its
    // backdrop instead of by the card that opened it.
    cardHoldFiredRef.current = false;
    setCardActionsGroup(null);
  }, []);

  // Ids of a card that still exist in the library: a record may keep a row of
  // a deleted file until the next scan prunes it.
  const groupTrackIds = useCallback(
    (group: LibraryGroup): string[] => group.trackIds.filter((id) => trackMap.has(id)),
    [trackMap]
  );

  const playCardGroup = useCallback(
    (group: LibraryGroup) => {
      const first = groupTrackIds(group)[0];
      if (first) onSelectTrack(first);
      closeCardActions();
    },
    [closeCardActions, groupTrackIds, onSelectTrack]
  );

  const shuffleCardGroup = useCallback(
    (group: LibraryGroup) => {
      const ids = groupTrackIds(group);
      const pick = ids[Math.floor(Math.random() * ids.length)];
      if (pick) {
        if (onShuffleGroup) onShuffleGroup(pick);
        else onSelectTrack(pick);
      }
      closeCardActions();
    },
    [closeCardActions, groupTrackIds, onSelectTrack, onShuffleGroup]
  );

  const queueCardGroup = useCallback(
    (group: LibraryGroup) => {
      const ids = groupTrackIds(group);
      if (ids.length > 0) {
        if (onAddTracksToQueue) onAddTracksToQueue(ids);
        else ids.forEach((id) => onAddToQueue(id));
      }
      closeCardActions();
    },
    [closeCardActions, groupTrackIds, onAddToQueue, onAddTracksToQueue]
  );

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

  const filteredTracks = useMemo(() => {
    // A jump from a cover narrows everything to that record: the album wins
    // over the group opened from a card, which wins over the active playlist.
    // The chip in the header is the way back.
    let base = tracks;
    if (albumFocus) {
      base = filterTracksByAlbum(tracks, albumFocus);
    } else if (selectedGroup) {
      const ids = new Set(selectedGroup.trackIds);
      base = tracks.filter((track) => ids.has(track.id));
    } else if (activePlaylist) {
      base = activePlaylist.trackIds
        .map((id) => trackMap.get(id))
        .filter((t): t is Track => Boolean(t));
    }

    // The text covers the file name and the folder path as well, and the quick
    // filters answer what the library already knows about each row.
    return filterLibraryTracks(base, searchQuery, quickFilters, favoriteIdSet);
  }, [
    activePlaylist,
    albumFocus,
    favoriteIdSet,
    quickFilters,
    searchQuery,
    selectedGroup,
    trackMap,
    tracks,
  ]);

  // Locale-aware and numeric ("Pista 2" before "Pista 10"); "Most played"
  // ranks by play count and falls back to the most recent playback.
  const displayedTracks = useMemo(
    () => sortLibraryTracks(filteredTracks, sortKey, addedOrder),
    [addedOrder, filteredTracks, sortKey]
  );

  // A group opened from a card lists its tracks; otherwise the card views are
  // the grid built from what the search and the filters left.
  const showGroups = viewMode !== 'songs' && !albumFocus && !selectedGroup;
  const groups = useMemo(() => {
    if (!showGroups) return [];
    if (viewMode === 'albums') return groupTracksByAlbum(filteredTracks);
    if (viewMode === 'artists') return groupTracksByArtist(filteredTracks);
    if (viewMode === 'genres') return groupTracksByGenre(filteredTracks);
    return groupTracksByFolder(filteredTracks);
  }, [filteredTracks, showGroups, viewMode]);

  // A 400-track list used to mount 400 rows at once, which blocked the main
  // thread for seconds when the search was cleared. The card grid pays the same
  // bill with its cards, so both views render only their window.
  const rowCount = showGroups ? Math.ceil(groups.length / gridColumns) : displayedTracks.length;
  const virtualizeRows = showGroups
    ? rowCount > GRID_VIRTUALIZE_ABOVE
    : displayedTracks.length > VIRTUALIZE_ABOVE;
  const {
    listRef: trackListRef,
    start: firstVisibleRow,
    end: lastVisibleRow,
    pitch: rowPitch,
    gap: rowGap,
    jumpTo: jumpToRow,
  } = useVirtualRows(rowCount, virtualizeRows);

  const attachListBox = useCallback(
    (box: HTMLDivElement | null) => {
      listBoxRef.current = box;
      trackListRef.current = box;
    },
    [trackListRef]
  );

  useLayoutEffect(() => {
    const box = listBoxRef.current;
    if (!box) return;
    const measure = () => {
      const width = box.clientWidth - 8; // `px-1` on each side of the scroller
      setGridColumns(
        Math.max(1, Math.floor((width + GRID_GAP) / (GRID_MIN_CARD + GRID_GAP)))
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // The range comes from a scroll measurement, so it can be stale for a frame
  // while the list changes under it (clearing a search is the worst case).
  // Clamping here guarantees a full window of rows no matter what the last
  // measurement said, so the list can never render itself empty with a huge
  // spacer in front.
  const minWindow = Math.min(rowCount, showGroups ? 2 : 14);
  const windowStart = virtualizeRows
    ? Math.max(0, Math.min(firstVisibleRow, rowCount - minWindow))
    : 0;
  const windowEnd = virtualizeRows
    ? Math.max(windowStart, Math.min(Math.max(lastVisibleRow, windowStart + minWindow), rowCount))
    : rowCount;
  const visibleTracks = displayedTracks.slice(windowStart, windowEnd);
  const groupRows = useMemo(() => {
    if (!showGroups) return [];
    const start = windowStart * gridColumns;
    const end = Math.min(windowEnd * gridColumns, groups.length);
    const rows: LibraryGroup[][] = [];
    for (let index = start; index < end; index += gridColumns) {
      rows.push(groups.slice(index, index + gridColumns));
    }
    return rows;
  }, [gridColumns, groups, showGroups, windowEnd, windowStart]);
  // The spacers use the row the list measured, minus the gap that `space-y`
  // puts after the spacer's own box.
  const rowsAbovePad = windowStart > 0 ? windowStart * rowPitch - rowGap : 0;
  const rowsBelowPad = windowEnd < rowCount ? (rowCount - windowEnd) * rowPitch - rowGap : 0;

  // The A–Z rail names the first item of every letter; the grid is always
  // sorted by name. A list ordered by date or plays has no letter to land on,
  // so it is indexed by title instead: picking a letter turns the list to that
  // order, which is the only one where the letter is where the rail says.
  const alphabeticalSort =
    sortKey === 'title' || sortKey === 'artist' || sortKey === 'album';
  const titleOrderedTracks = useMemo(
    () =>
      showGroups || alphabeticalSort
        ? []
        : sortLibraryTracks(filteredTracks, 'title', addedOrder),
    [addedOrder, alphabeticalSort, filteredTracks, showGroups]
  );
  const indexNames = useMemo(() => {
    if (showGroups) return groups.map((group) => group.name);
    if (alphabeticalSort) {
      return displayedTracks.map((track) =>
        sortKey === 'title' ? track.title : sortKey === 'artist' ? track.artist : track.album
      );
    }
    return titleOrderedTracks.map((track) => track.title);
  }, [alphabeticalSort, displayedTracks, groups, showGroups, sortKey, titleOrderedTracks]);
  const indexSections = useMemo(() => buildLibraryIndex(indexNames), [indexNames]);
  const showIndexRail = indexSections.length > 1;
  const [indexLetter, setIndexLetter] = useState<string | null>(null);
  const indexRailRef = useRef<HTMLDivElement | null>(null);
  const indexDraggingRef = useRef(false);

  const pendingIndexJumpRef = useRef<number | null>(null);
  // A jump asked for on this commit must survive the scroll reset, whichever
  // of the two effects runs first.
  const keepScrollForJumpRef = useRef(false);
  const jumpToIndexSection = useCallback(
    (section: LibraryIndexSection) => {
      // The grid jumps in rows: the card sits in the row that holds it.
      const row = showGroups ? Math.floor(section.index / gridColumns) : section.index;
      if (!showGroups && !alphabeticalSort) {
        // The list is in another order: changing it to title order is what
        // makes the letter true, and the jump waits for that render.
        pendingIndexJumpRef.current = row;
        keepScrollForJumpRef.current = true;
        setSortKey('title');
      } else {
        jumpToRow(row);
      }
      setIndexLetter(section.letter);
    },
    [alphabeticalSort, gridColumns, jumpToRow, showGroups]
  );

  const selectIndexAt = (clientY: number) => {
    const rail = indexRailRef.current;
    if (!rail || indexSections.length === 0) return;
    const rect = rail.getBoundingClientRect();
    if (rect.height <= 0) return;
    // The letters share the rail height, so the finger's height picks one.
    const ratio = Math.min(0.999, Math.max(0, (clientY - rect.top) / rect.height));
    const section = indexSections[Math.floor(ratio * indexSections.length)];
    if (section) jumpToIndexSection(section);
  };

  // A letter was picked while the list was in another order: land on it once
  // the title order is on screen. The reset below keeps the offset for it, so
  // this does not depend on being declared after that reset.
  useEffect(() => {
    const pending = pendingIndexJumpRef.current;
    if (pending === null || !alphabeticalSort) return;
    pendingIndexJumpRef.current = null;
    jumpToRow(pending);
  }, [alphabeticalSort, jumpToRow]);

  // Art is stored, not loaded: the rows in the window ask for theirs and the
  // rest of the library costs nothing.
  useEffect(() => {
    if (!onRevealCovers || showGroups) return;
    const ids: string[] = [];
    const end = Math.min(windowEnd, displayedTracks.length);
    for (let i = windowStart; i < end; i += 1) {
      const trk = displayedTracks[i];
      if (trk && !trk.coverUrl) ids.push(trk.id);
    }
    if (ids.length > 0) onRevealCovers(ids);
  }, [displayedTracks, onRevealCovers, windowEnd, windowStart]);

  // A visible card asks for one member without art at a time: if the stored
  // picture sits on a later track, the next pass finds it. Asking for every
  // member at once kept thousands of covers in memory while scrolling.
  useEffect(() => {
    if (!onRevealCovers || !showGroups) return;
    const ids = groups
      .filter((group) => visibleGroupKeys.has(group.key) && !group.coverUrl)
      .map((group) => group.trackIds.find((id) => !trackMap.get(id)?.coverUrl))
      .filter((id): id is string => Boolean(id))
      .slice(0, 24);
    if (ids.length > 0) onRevealCovers(ids);
  }, [groups, onRevealCovers, showGroups, trackMap, visibleGroupKeys]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, viewMode);
    } catch {
      // The tab still works for this session without storage.
    }
  }, [viewMode]);

  // The viewport decides which cards ask for their art. A key stays once seen,
  // so a card that scrolled away keeps its cover. One observer lasts for the
  // whole grid: the window mounts and unmounts cards as it scrolls.
  useEffect(() => {
    if (!showGroups) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleGroupKeys((prev) => {
          const next = new Set(prev);
          let changed = false;
          entries.forEach((entry) => {
            const key = (entry.target as HTMLElement).dataset.groupKey;
            if (!key) return;
            if (entry.isIntersecting) {
              if (!next.has(key)) {
                next.add(key);
                changed = true;
              }
            } else if (next.delete(key)) {
              // Off screen: the window unmounts it, so nothing is left to ask.
              changed = true;
            }
          });
          return changed ? next : prev;
        });
      },
      { root: trackListRef.current, rootMargin: '200px' }
    );
    groupObserverRef.current = observer;
    groupCardRefs.current.forEach((card) => observer.observe(card));
    return () => {
      observer.disconnect();
      groupObserverRef.current = null;
    };
  }, [showGroups, trackListRef]);

  const attachGroupCard = useCallback((key: string, card: HTMLButtonElement | null) => {
    const previous = groupCardRefs.current.get(key);
    if (card) {
      groupCardRefs.current.set(key, card);
      if (previous !== card) {
        if (previous) groupObserverRef.current?.unobserve(previous);
        groupObserverRef.current?.observe(card);
      }
      return;
    }
    groupCardRefs.current.delete(key);
    if (previous) groupObserverRef.current?.unobserve(previous);
  }, []);

  const hasViewFilter = searchQuery.trim().length > 0 || quickFilters.length > 0;

  // 16k tracks: summing them on every render (the window moves on each scroll
  // frame) is work the header does not need to repeat.
  const totalDurationLabel = useMemo(
    () => formatTotalDuration(displayedTracks),
    [displayedTracks]
  );

  // The list is its own scroller now, so it keeps its offset when the view
  // changes: without this, switching container or typing a search dropped the
  // reader in the middle of a different list.
  useEffect(() => {
    // The rail asked for a jump on this commit: it owns the offset.
    if (keepScrollForJumpRef.current) {
      keepScrollForJumpRef.current = false;
      return;
    }
    const box = trackListRef.current;
    if (box) box.scrollTop = 0;
  }, [
    activePlaylistId,
    albumFocus,
    quickFilters,
    searchQuery,
    selectedGroup,
    sortKey,
    trackListRef,
    viewMode,
  ]);

  // Another container or a record opened from the deck clears the card that
  // was open, so the two scopes never stack.
  useEffect(() => {
    setSelectedGroup(null);
  }, [activePlaylistId, albumFocus]);

  const handleFilesInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onFilesSelected(e.target.files);
      e.target.value = '';
    }
  };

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
    setSelectedGroup(null);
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

  // The record or card that narrowed the list. One chip, whichever opened it.
  const scopeChip = albumFocus
    ? {
        label: albumFocus.album,
        aria: `${t.lib.clear}: ${albumFocus.album}`,
        onClear: onClearAlbumFocus,
      }
    : selectedGroup
      ? {
          label: groupLabel(selectedGroup),
          aria: `${t.lib.clear}: ${groupLabel(selectedGroup)}`,
          onClear: () => setSelectedGroup(null),
        }
      : null;

  return (
    <div
      // The panel is the column the sub-view hands its height to: the header,
      // the strip and the search keep their box at the top and the list is the
      // only row that scrolls, so the search never leaves the screen and every
      // row the surface does not spend on chrome is a row of music.
      className="flex flex-col h-full min-h-0"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* The sheet sits on the body: the panel animates and clips, which would
          otherwise turn a fixed overlay into a box inside the panel. */}
      {cardActionsGroup &&
        createPortal(
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 p-3 sm:items-center"
          role="presentation"
          onClick={closeCardActions}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={cardActionsGroup.name || t.lib.title}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#23262F] p-2 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="truncate px-2 pb-1.5 pt-1 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              {cardActionsGroup.name}
            </p>
            <button
              type="button"
              onClick={() => playCardGroup(cardActionsGroup)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[42px]"
            >
              <Play className="w-4 h-4 shrink-0 text-[var(--signal)]" />
              <span className="truncate">{t.lib.play}</span>
            </button>
            <button
              type="button"
              onClick={() => shuffleCardGroup(cardActionsGroup)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[42px]"
            >
              <Shuffle className="w-4 h-4 shrink-0 text-[var(--signal)]" />
              <span className="truncate">{t.lib.shufflePlay}</span>
            </button>
            <button
              type="button"
              onClick={() => queueCardGroup(cardActionsGroup)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[42px]"
            >
              <ListPlus className="w-4 h-4 shrink-0 text-[var(--signal)]" />
              <span className="truncate">{t.lib.addToQueue}</span>
            </button>
            <button
              type="button"
              onClick={closeCardActions}
              className="mt-1 flex w-full items-center justify-center rounded-xl px-2.5 py-2 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[38px]"
            >
              {t.lib.cancel}
            </button>
          </div>
        </div>,
          document.body
        )}
      {/* The quick filters, behind the button in the bar. */}
      {filtersOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 p-3 sm:items-center"
            role="presentation"
            onClick={() => setFiltersOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t.lib.filters}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#23262F] p-2 shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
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
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[42px]"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        active
                          ? 'border-[var(--signal)] bg-[var(--signal)] text-[var(--signal-ink)]'
                          : 'border-black/25 dark:border-white/25'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setFiltersOpen(false);
                  setIsCreatingPlaylist(true);
                  setNewPlaylistName('');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[42px]"
              >
                <Plus className="w-4 h-4 shrink-0 text-[var(--signal)]" />
                <span className="truncate">{t.lib.newPlaylist}</span>
              </button>
              {hasViewFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickFilters([]);
                    setSearchQuery('');
                    setFiltersOpen(false);
                  }}
                  className="mt-1 flex w-full items-center justify-center rounded-xl px-2.5 py-2 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 hover:bg-[#EFF1F5] dark:hover:bg-[#171920] transition-colors cursor-pointer min-h-[38px]"
                >
                  {t.lib.filterClear}
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
      {/* One bar: the track and the views share it. Two headers and a strip
          used to take a third of a phone screen away from the rows. */}
      <div className={`shrink-0 -mx-4 -mt-4 mb-2 bg-[#090A0C] text-white px-3 py-2 flex flex-col gap-1.5 ${chromeHidden ? 'hidden' : ''}`}>
        {topBar}
        <div className="flex items-center gap-1.5 min-w-0">
          <div
            role="tablist"
            aria-label={t.lib.viewLabel}
            className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto hw-scroll rounded-lg bg-white/10 p-0.5"
          >
        {LIBRARY_VIEWS.map((view) => {
          const active = viewMode === view;
          return (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setViewMode(view);
                setSelectedGroup(null);
                setVisibleGroupKeys(new Set());
              }}
              className={`inline-flex shrink-0 items-center justify-center rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer min-h-[28px] ${
                active
                  ? 'bg-white text-[#111317] shadow-sm'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              {viewLabels[view]}
            </button>
          );
        })}
          </div>
          {scopeChip ? (
            <button
              type="button"
              onClick={scopeChip.onClear}
              aria-label={scopeChip.aria}
              title={scopeChip.aria}
              className="inline-flex shrink-0 items-center gap-1 max-w-[28%] rounded-md border border-[var(--signal)]/45 bg-[var(--signal)]/10 px-1 py-0.5 text-[var(--signal)] cursor-pointer"
            >
              <span className="truncate text-[10px] font-semibold">{scopeChip.label}</span>
              <X className="w-3 h-3 shrink-0" />
            </button>
          ) : (
            <span className="shrink-0 font-mono text-[10px] text-neutral-400 tabular-nums">
              {displayedTracks.length}
            </span>
          )}
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            aria-label={t.lib.filters}
            title={t.lib.filters}
            aria-expanded={filtersOpen}
            className="relative inline-flex shrink-0 items-center justify-center w-[28px] h-[28px] rounded-md bg-[#272B35] hover:bg-[#333845] text-white transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0 text-[var(--signal)]" />
            {quickFilters.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 min-w-[12px] h-[12px] rounded-full bg-[var(--signal)] px-0.5 text-[8px] font-bold leading-[12px] text-[var(--signal-ink)]">
                {quickFilters.length}
              </span>
            )}
          </button>
          {FOLDER_PICKER_USABLE ? (
            <button
              type="button"
              onClick={onAddLibraryFolder}
              aria-label={t.settings.addFolderBtn}
              title={t.settings.addFolderBtn}
              className="inline-flex shrink-0 items-center justify-center w-[28px] h-[28px] rounded-md bg-[#272B35] hover:bg-[#333845] text-white transition-colors cursor-pointer"
            >
              <FolderPlus className="w-4 h-4 shrink-0 text-[var(--signal)]" />
            </button>
          ) : (
            <label
              aria-label={t.lib.importAudio}
              title={t.lib.importAudio}
              className="inline-flex shrink-0 items-center justify-center w-[28px] h-[28px] rounded-md bg-[#272B35] hover:bg-[#333845] text-white transition-colors cursor-pointer"
            >
              <FolderPlus className="w-4 h-4 shrink-0 text-[var(--signal)]" />
              <input
                type="file"
                accept="audio/*,.lrc"
                multiple
                className="hidden"
                onChange={handleFilesInput}
              />
            </label>
          )}
        </div>
      </div>

      {importProgress && importProgress.total > 0 && (
        <div className="shrink-0 mt-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white/75 dark:bg-[#23262F]/75 px-3 py-2.5">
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
      {/* Only the containers stay on screen, and only when there is one to
          pick: with no playlists the strip had one chip and cost 60 px. The
          quick filters moved to the sheet behind the button in the bar. */}
      {(playlists.length > 0 || isCreatingPlaylist) && (
      <div className="shrink-0 py-2.5 flex items-center gap-1.5 flex-nowrap overflow-x-auto hw-scroll px-1 -mx-1">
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
      )}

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

      {/* Reproducidas Recientemente: one line of chips instead of a card, so the
          tracks below start that much higher on a phone. */}
      <div className={`shrink-0 mb-2.5 flex items-center gap-2 min-w-0 ${chromeHidden ? 'hidden' : ''}`}>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsRecentExpanded((prev) => !prev)}
            aria-label={t.lib.recentlyPlayed}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
          >
            <Clock3 className="w-3.5 h-3.5 text-[var(--signal)] shrink-0" />
            {/* The label needs half the row on a phone and would leave the chips
                no width; from sm up it comes back in full. */}
            <span className="hidden font-display text-xs font-bold uppercase tracking-wider text-[#111317] dark:text-[#F3F4F6] truncate">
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

        </div>

        <AnimatePresence initial={false}>
          {isRecentExpanded && (
            <motion.div
              key="recent-sessions-strip"
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex-1 min-w-0 overflow-hidden"
            >
              {resolvedRecentSessions.length === 0 ? (
                <p className="text-[10.5px] text-neutral-500 dark:text-neutral-400">
                  {t.lib.noRecentSessions}
                </p>
              ) : (
                /* `contain: inline-size` keeps this strip's width out of its
                   ancestors' min-content: seven 224px cards add up to 1624px and
                   that number climbed through every block up to the console card,
                   pushing the deck 346px off screen. */
                <div className="flex items-center gap-1.5 overflow-x-auto hw-scroll [contain:inline-size]">
                  {resolvedRecentSessions.map(({ entry, track, containerName }) => {
                    const isCurrent = track.id === currentTrackId;
                    const canResume = entry.resumeAt > 5 && entry.resumeAt < track.duration - 5;
                    return (
                      <div key={entry.trackId} className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() => onSelectRecentTrack(track.id, canResume ? entry.resumeAt : 0)}
                          aria-label={`${track.title} · ${track.artist}${containerName ? ` · ${containerName}` : ''} · ${isCurrent && isPlaying ? t.lib.inProgress : formatRelativeTime(entry.playedAt, t.lib)}`}
                          className={`relative z-10 inline-flex max-w-[150px] items-center gap-1.5 rounded-lg pl-1 pr-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-[#090A0C] text-white dark:ring-1 dark:ring-[var(--signal)]/50'
                              : 'bg-[#EFF1F5] dark:bg-[#171920] hover:bg-[#E2E5EC] dark:hover:bg-[#1E212B] text-[#111317] dark:text-[#F3F4F6]'
                          }`}
                        >
                          <span
                            className={`relative w-5 h-5 rounded overflow-hidden flex items-center justify-center shrink-0 font-mono text-[9px] font-bold ${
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
                              </>
                            ) : isCurrent && isPlaying ? (
                              <AudioLines className="w-2.5 h-2.5" />
                            ) : (
                              <Play className="w-2.5 h-2.5 fill-current" />
                            )}
                          </span>

                          <span className="truncate">{track.title}</span>
                          {isCurrent && isPlaying && (
                            <AudioLines className="w-2.5 h-2.5 shrink-0 text-[var(--signal)]" />
                          )}
                          {canResume && !isCurrent && (
                            <RotateCcw
                              className="w-2.5 h-2.5 shrink-0 text-[var(--signal-text)]"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {resolvedRecentSessions.length > 0 && isRecentExpanded && (
          <button
            type="button"
            onClick={onClearRecentHistory}
            className="shrink-0 text-[10.5px] font-semibold text-neutral-500 dark:text-neutral-400 hover:text-[var(--signal)] transition-colors cursor-pointer whitespace-nowrap"
          >
            {t.lib.clear}
          </button>
        )}
      </div>

      {/* Search + sort: a view over the container, it never reorders the queue */}
      <div className={`shrink-0 flex items-center gap-2 pb-2.5 ${chromeHidden ? 'hidden' : ''}`}>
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
        {/* The cards have their own order (name, then artist), so the sort
            control belongs to the song list only. */}
        {!showGroups && (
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
        )}
      </div>

      {/* Drag & Drop Zone (shown in main library or when dragging files).
          Phones cannot drag files in and already import through the button, so
          it only costs height there. */}
      {(activePlaylistId === 'all' || isDragging) && (
        <div
          className={`hidden mb-2.5 rounded-xl border border-dashed px-4 py-2.5 items-center justify-between gap-3 transition-colors ${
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
      <div className="flex-1 min-h-0 flex gap-0.5">
      <div
        ref={attachListBox}
        // Scroll anchoring would shift the page when rows above the viewport are
        // replaced by the top spacer, and that shift made the window jump to the
        // end of the list. The spacers already keep the height stable.
        style={{ overflowAnchor: 'none' }}
        onScroll={handleListScroll}
        className={`flex-1 min-h-0 overflow-y-auto hw-scroll px-1 py-1 -mx-1 ${
          showGroups ? 'space-y-3' : 'space-y-1.5'
        }`}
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
            {/* An empty library on a phone has no drop zone and the header's
                action is icon-only: the label belongs where there is nothing
                else to press. */}
            {!hasViewFilter && tracks.length === 0 && (
              FOLDER_PICKER_USABLE ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {/* The folder is the real import on a phone: it brings the
                      whole record, its art and its files, not one song at a
                      time. Picking songs stays as the secondary path. */}
                  <button
                    type="button"
                    onClick={onAddLibraryFolder}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                  >
                    <FolderPlus className="w-4 h-4 shrink-0" />
                    <span>{t.settings.addFolderBtn}</span>
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/70 dark:bg-[#23262F] hover:bg-white dark:hover:bg-[#2C303B] text-neutral-700 dark:text-neutral-300 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap">
                    <FileAudio className="w-4 h-4 shrink-0 text-[var(--signal)]" />
                    <span>{t.lib.importAudio}</span>
                    <input
                      type="file"
                      accept="audio/*,.lrc"
                      multiple
                      className="hidden"
                      onChange={handleFilesInput}
                    />
                  </label>
                </div>
              ) : (
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap">
                  <FolderPlus className="w-4 h-4 shrink-0" />
                  <span>{t.lib.importAudio}</span>
                  <input
                    type="file"
                    accept="audio/*,.lrc"
                    multiple
                    className="hidden"
                    onChange={handleFilesInput}
                  />
                </label>
              )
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
        ) : showGroups ? (
          <>
            {rowsAbovePad > 0 && (
              <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsAbovePad }} />
            )}
            {groupRows.map((row, rowIndex) => (
              <div
                key={row[0].key}
                data-row-index={windowStart + rowIndex}
                className="library-row grid gap-3"
                style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}
              >
                {row.map((group) => {
                  const label = groupLabel(group);
                  const count = group.trackIds.length;
                  const subtitle =
                    viewMode === 'albums'
                      ? group.artist ||
                        (group.variousArtists ? t.lib.variousArtists : t.lib.unknownArtist)
                      : `${count} ${count === 1 ? t.lib.trackSingle : t.lib.trackPlural}`;
                  return (
                <button
                  key={group.key}
                  type="button"
                  ref={(card) => attachGroupCard(group.key, card)}
                  data-group-key={group.key}
                  onPointerDown={(event) => startCardHold(group, event.clientX, event.clientY)}
                  onPointerMove={(event) => {
                    if (cardHoldTimerRef.current === null) return;
                    const dx = event.clientX - cardHoldStartRef.current.x;
                    const dy = event.clientY - cardHoldStartRef.current.y;
                    // A drag scrolls the grid; it is not a hold.
                    if (Math.hypot(dx, dy) > 10) clearCardHold();
                  }}
                  onPointerUp={clearCardHold}
                  onPointerLeave={clearCardHold}
                  onPointerCancel={clearCardHold}
                  onContextMenu={(event) => event.preventDefault()}
                  onClick={() => {
                    // The hold already opened the menu: this release is not a tap.
                    if (cardHoldFiredRef.current) {
                      cardHoldFiredRef.current = false;
                      return;
                    }
                    setSelectedGroup(group);
                  }}
                  className="group flex min-w-0 flex-col text-left cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[var(--signal)]"
                >
                  {/* Large art, the way a record library is browsed: the cover
                      is the card. Artists read as a round portrait; a genre
                      card shows the art of its first track. */}
                  <div
                    className={`relative aspect-square w-full overflow-hidden bg-[#EFF1F5] dark:bg-[#171920] ring-1 ring-black/5 dark:ring-white/10 ${
                      viewMode === 'artists' ? 'rounded-full' : 'rounded-xl'
                    }`}
                  >
                    {group.coverUrl ? (
                      <img
                        src={group.coverUrl}
                        alt={`${t.oled.coverAlt} ${label}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-neutral-400 dark:text-neutral-500">
                        <GroupIcon className="w-1/3 h-1/3" />
                      </div>
                    )}
                  </div>
                  <span className="mt-1.5 block w-full truncate text-xs font-semibold text-[#111317] dark:text-[#F3F4F6]">
                    {label}
                  </span>
                  <span className="block w-full truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                    {subtitle}
                  </span>
                </button>
                  );
                })}
              </div>
            ))}
            {rowsBelowPad > 0 && (
              <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsBelowPad }} />
            )}
          </>
        ) : (
          <>
            {rowsAbovePad > 0 && (
              <div aria-hidden="true" className="pointer-events-none" style={{ height: rowsAbovePad }} />
            )}
            <AnimatePresence mode="popLayout" initial={false}>
            {visibleTracks.map((trk, rowIndex) => {
              const idx = virtualizeRows ? windowStart + rowIndex : rowIndex;
              const isCurrent = trk.id === currentTrackId;
              const isCoverDownloading = downloadingCoverIds.has(trk.id);
              const coverError = coverErrors[trk.id];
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
                  data-row-index={idx}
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
                    className={`@container relative z-10 group rounded-xl transition-colors ${
                      isCurrent
                        ? 'bg-[#090A0C] text-white dark:ring-1 dark:ring-[var(--signal)]/50'
                        : 'bg-white dark:bg-[#23262F] hover:bg-[#E7E9EF] dark:hover:bg-[#2C303B] text-[#111317] dark:text-[#F3F4F6]'
                    }`}
                  >
                  <div className="flex items-center justify-between gap-[10px] px-[12px] py-[10px]">
                    <button
                      type="button"
                      onClick={() => onSelectTrack(trk.id)}
                      className="flex items-center gap-[12px] flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div
                        className={`relative w-[40px] h-[40px] rounded-lg overflow-hidden flex items-center justify-center font-mono text-xs font-bold shrink-0 transition-colors ${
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
                          trk.indexLabel && trk.indexLabel !== '00'
                            ? trk.indexLabel
                            : String(idx + 1).padStart(2, '0')
                        )}
                      </div>

                      <div className="min-w-0 flex-1 overflow-hidden">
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
                          {/* The readout slot doubles as the cover failure notice:
                              same line and same 10px text, so the row keeps its
                              height and the spinner stopping never goes silent. */}
                          {coverError ? (
                            <span
                              title={coverError}
                              className="min-w-0 truncate font-mono text-[10px] font-semibold text-[var(--error)]"
                            >
                              {coverError}
                            </span>
                          ) : (
                            <>
                              <span aria-hidden="true" className="shrink-0 @max-[430px]:hidden">
                                ·
                              </span>
                              <span className="font-mono text-[10px] shrink-0 @max-[430px]:hidden">
                                {trk.format} {trk.sampleRate}
                              </span>
                            </>
                          )}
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

                    <div className="flex items-center gap-[4px] shrink-0">
                      {/* The same button covers both cases: a track without art
                          fetches one, a track with the wrong art asks for another
                          and replaces the stored bytes. */}
                      <button
                        type="button"
                        onClick={() => {
                          setCoverMenuNotice(null);
                          setCoverMenuTrackId(trk.id);
                        }}
                        disabled={isCoverDownloading}
                        title={trk.coverUrl ? t.lib.replaceCover : t.lib.downloadCoverInternet}
                        aria-label={`${trk.coverUrl ? t.lib.replaceCover : t.lib.downloadCoverInternet}: ${trk.title}`}
                        className={`p-[6px] rounded-lg transition-colors cursor-pointer ${
                          isCurrent
                            ? 'text-[var(--signal)] hover:bg-white/10'
                            : 'text-[var(--signal)] hover:bg-[var(--signal)]/10'
                        }`}
                      >
                        {isCoverDownloading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : trk.coverUrl ? (
                          <RefreshCw className="w-[14px] h-[14px]" />
                        ) : (
                          <CloudDownload className="w-[14px] h-[14px]" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenTrackLyrics(trk.id)}
                        title={t.lib.viewOrSearchLyrics}
                        aria-label={`${t.lib.viewOrSearchLyrics}: ${trk.title}`}
                        className={`p-[6px] rounded-lg transition-colors cursor-pointer ${
                          isCurrent
                            ? 'text-neutral-300 hover:text-white hover:bg-white/10'
                            : 'text-neutral-400 hover:text-[#111317] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <FileText className="w-[14px] h-[14px]" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAssigningTrackId((prev) => (prev === trk.id ? null : trk.id));
                          setQuickListName('');
                        }}
                        title={t.lib.organizeInLists}
                        aria-label={`${t.lib.organizeInLists}: ${trk.title}`}
                        className={`p-[6px] rounded-lg transition-colors cursor-pointer ${
                          isAssigning
                            ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                            : isCurrent
                              ? 'text-neutral-300 hover:text-white hover:bg-white/10'
                              : 'text-neutral-400 hover:text-[#111317] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                      >
                        <ListPlus className="w-[14px] h-[14px]" />
                      </button>

                      <span
                        className={`font-mono text-[11px] tabular-nums ml-0.5 @max-[430px]:hidden ${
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
                          className={`p-[6px] rounded-lg transition-colors cursor-pointer ${
                            isCurrent
                              ? 'text-neutral-400 hover:text-white hover:bg-white/10'
                              : 'text-neutral-400 hover:text-[var(--error)] hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                        >
                          <FolderMinus className="w-[14px] h-[14px]" />
                        </button>
                      ) : (
                        trk.sourceType === 'file' && (
                          <button
                            type="button"
                            onClick={() => onRemoveTrack(trk.id)}
                            aria-label={`${t.lib.removeTrack} ${trk.title}`}
                            className={`p-[6px] rounded-lg transition-colors cursor-pointer ${
                              isCurrent
                                ? 'text-neutral-400 hover:text-white hover:bg-white/10'
                                : 'text-neutral-400 hover:text-[var(--error)] hover:bg-black/5 dark:hover:bg-white/10'
                            }`}
                          >
                            <Trash2 className="w-[14px] h-[14px]" />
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
      {showIndexRail && (
        <div className="relative z-10 shrink-0 flex">
          {/* Tap or drag: the finger's height on the rail picks the letter and
              the bubble names it while it moves. The letters share the rail
              height, so the whole alphabet shows and each letter sits where
              the tap maths expects it. */}
          <div
            ref={indexRailRef}
            className="flex self-stretch flex-col touch-none select-none cursor-pointer"
            onPointerDown={(event) => {
              event.preventDefault();
              indexDraggingRef.current = true;
              selectIndexAt(event.clientY);
              // Capture is what keeps the drag on the rail; a pointer that is
              // already gone must not take the jump down with it.
              if (event.currentTarget.isConnected) {
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  // No active pointer: the jump above still stands.
                }
              }
            }}
            onPointerMove={(event) => {
              if (indexDraggingRef.current) selectIndexAt(event.clientY);
            }}
            onPointerUp={(event) => {
              indexDraggingRef.current = false;
              setIndexLetter(null);
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={() => {
              indexDraggingRef.current = false;
              setIndexLetter(null);
            }}
          >
            {indexSections.map((section) => (
              <span
                key={section.letter}
                className="flex min-h-0 w-5 flex-1 basis-0 items-center justify-center text-[9px] font-bold leading-none text-neutral-500 dark:text-neutral-400"
              >
                {section.letter}
              </span>
            ))}
          </div>
          {indexLetter && (
            <span className="pointer-events-none absolute right-5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl bg-[var(--signal)] text-base font-bold text-[var(--signal-ink)] shadow-lg">
              {indexLetter}
            </span>
          )}
        </div>
      )}
      </div>

      {coverMenuTrackId &&
        (() => {
          const target = tracks.find((entry) => entry.id === coverMenuTrackId);
          if (!target) return null;
          const run = async (action: () => Promise<CoverActionResult>) => {
            setCoverMenuBusy(true);
            setCoverMenuNotice(null);
            const result = await action().catch(() => 'nothing' as CoverActionResult);
            setCoverMenuBusy(false);
            if (result === 'ok') {
              setCoverMenuTrackId(null);
              return;
            }
            setCoverMenuNotice(
              result === 'no-art'
                ? t.lib.coverNoArt
                : result === 'read-error'
                  ? t.lib.coverReadError
                  : t.lib.coverNoUndo
            );
          };
          const actionClass =
            'w-full text-left rounded-xl px-3 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12]';
          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              role="dialog"
              aria-modal="true"
              aria-label={t.lib.coverMenuTitle}
              onClick={() => setCoverMenuTrackId(null)}
            >
              <div
                className="w-full max-w-sm rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#14161b] p-3 shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="px-2 pb-2">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                    {t.lib.coverMenuTitle}
                  </div>
                  <div className="truncate text-sm font-semibold">{target.title}</div>
                  {coverMenuLayout && (
                    <div className="pt-1 text-[10px] font-mono uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                      {coverMenuLayout === 'disc' ? t.lib.coverAlbumDisc : t.lib.coverAlbumPerArtist}
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    disabled={coverMenuBusy}
                    onClick={() => void run(() => onRestoreFileCover(target.id, 'track'))}
                    className={actionClass}
                  >
                    {t.lib.coverFromFile}
                  </button>
                  <button
                    type="button"
                    disabled={coverMenuBusy}
                    onClick={() => void run(() => onRestoreFileCover(target.id, 'record'))}
                    className={actionClass}
                  >
                    {t.lib.coverFromFileRecord}
                  </button>
                  <button
                    type="button"
                    disabled={coverMenuBusy || !target.coverUndo}
                    onClick={() => void run(() => onUndoCoverChange(target.id, 'track'))}
                    className={actionClass}
                  >
                    {t.lib.coverUndo}
                  </button>
                  <button
                    type="button"
                    disabled={coverMenuBusy || !target.coverUndo}
                    onClick={() => void run(() => onUndoCoverChange(target.id, 'record'))}
                    className={actionClass}
                  >
                    {t.lib.coverUndoRecord}
                  </button>
                  <div className="my-1 h-px bg-black/10 dark:bg-white/10" />
                  <button
                    type="button"
                    onClick={() => {
                      setCoverMenuTrackId(null);
                      if (target.coverUrl) onReplaceTrackCover(target.id);
                      else onDownloadTrackCover(target.id);
                    }}
                    className={actionClass}
                  >
                    {target.coverUrl ? t.lib.replaceCover : t.lib.downloadCoverInternet}
                  </button>
                </div>
                {coverMenuNotice && (
                  <div className="px-2 pt-2 text-[11px] text-[var(--warn)]">{coverMenuNotice}</div>
                )}
                <button
                  type="button"
                  onClick={() => setCoverMenuTrackId(null)}
                  className="mt-2 w-full rounded-xl px-3 py-2 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  {t.lib.closeListSelector}
                </button>
              </div>
            </div>
          );
        })()}
    </div>
  );
};
