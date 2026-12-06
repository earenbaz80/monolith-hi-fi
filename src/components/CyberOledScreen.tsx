import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Disc3,
  ExternalLink,
  FileText,
  ListMusic,
  Loader2,
  MoonStar,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { BudsBattery } from '../services/budsProtocol';
import { GainMode, Track } from '../types/audio';
import { useDeepOled } from '../context/DeepOledContext';
import { useI18n } from '../context/LanguageContext';
import { parseLrcLyrics, stripLrcTimestamps } from '../utils/audioMetadata';
import type { AlbumFocus } from '../services/librarySearch';
import { formatTime } from '../utils/formatTime';
import { describePlaybackRate } from '../utils/rateStatus';
import { useLyricsFollow } from '../hooks/useLyricsFollow';
import { useCoverTone } from '../hooks/useCoverTone';
import { AutoScrollText } from './AutoScrollText';

/** Album label over a cover: no scrim plate. The text carries a 1px outline in
 *  eight directions plus a soft drop for depth — the four axis offsets are what
 *  the diagonals miss, without them its lightest edge falls from 13.8:1 to
 *  4.2:1 on a white cover, and a separate 1px blurred ring adds nothing.
 *  The outline only saves the stroke, though: white ink on white art is 1:1, so
 *  a bright bottom band flips the label to near-black with a white outline. */
const COVER_LABEL_BASE = 'font-mono text-[10px] font-semibold tracking-wider';
const COVER_LABEL_ON_DARK =
  COVER_LABEL_BASE +
  ' text-white [text-shadow:0_1px_0_rgba(0,0,0,0.95),0_-1px_0_rgba(0,0,0,0.95),1px_0_0_rgba(0,0,0,0.95),-1px_0_0_rgba(0,0,0,0.95),1px_1px_0_rgba(0,0,0,0.85),-1px_-1px_0_rgba(0,0,0,0.85),1px_-1px_0_rgba(0,0,0,0.85),-1px_1px_0_rgba(0,0,0,0.85),0_2px_6px_rgba(0,0,0,0.9)]';
const COVER_LABEL_ON_LIGHT =
  COVER_LABEL_BASE +
  ' text-[#0B0C10] [text-shadow:0_1px_0_rgba(255,255,255,0.9),0_-1px_0_rgba(255,255,255,0.9),1px_0_0_rgba(255,255,255,0.9),-1px_0_0_rgba(255,255,255,0.9),1px_1px_0_rgba(255,255,255,0.8),-1px_-1px_0_rgba(255,255,255,0.8),1px_-1px_0_rgba(255,255,255,0.8),-1px_1px_0_rgba(255,255,255,0.8),0_2px_6px_rgba(0,0,0,0.45)]';

const CoverAlbumLabel: React.FC<{ text: string; src?: string | null }> = ({ text, src }) => {
  const tone = useCoverTone(src);
  return (
    <div className="oled-cover-label pointer-events-none absolute inset-x-0 bottom-0 flex items-end px-2.5 pb-1.5">
      <AutoScrollText
        text={text}
        truncate
        className="w-full"
        textClassName={tone === 'light' ? COVER_LABEL_ON_LIGHT : COVER_LABEL_ON_DARK}
      />
    </div>
  );
};

interface CyberOledScreenProps {
  track: Track;
  queueTracks: Track[];
  /** The whole local library: the album sheet lists the record installed here,
   *  not only the tracks the current queue happens to hold. */
  libraryTracks: Track[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  gainMode: GainMode;
  pureDirect: boolean;
  analogWarmth: boolean;
  autoGain: boolean;
  autoGainTrimDb: number;
  actualSampleRate: number;
  /** Rate the browser was asked for; differs from `actualSampleRate` when it refused. */
  requestedSampleRate: number | null;
  /** Output device label, or null when this browser cannot choose one. */
  outputLabel: string | null;
  /** True while the graph is being rebuilt at another rate. */
  rateChangePending: boolean;
  showLyrics: boolean;
  lyricsLoading: boolean;
  lyricsError: string | null;
  coverLoading: boolean;
  coverError: string | null;
  onSeek: (seconds: number) => void;
  onToggleLyrics: () => void;
  onDownloadCover: () => void;
  /** Asks for a different picture when the cover on screen is the wrong one. */
  onReplaceCover: () => void;
  /**
   * Battery of the paired earbuds, when they report it. The telemetry strip is
   * the one place on the deck that always has room for one more short readout.
   */
  budsBattery?: BudsBattery | null;
  onSearchLyrics: (artist: string, title: string) => void;
  /** Opens the configured lyrics app; absent when none is configured. */
  onOpenLyricsApp?: () => void;
  onSelectTrack: (trackId: string) => void;
  onStepTrack: (delta: -1 | 1) => void;
  /** Holding a cover opens the record it belongs to. */
  onOpenAlbum: (album: AlbumFocus) => void;
}

const CAROUSEL_3D_STORAGE_KEY = 'monolith-carousel-3d-v1';

/** How long a finger stays on a cover before it opens the record. */
const ALBUM_PRESS_MS = 520;

export const CyberOledScreen: React.FC<CyberOledScreenProps> = ({
  track,
  queueTracks,
  libraryTracks,
  isPlaying,
  currentTime,
  duration,
  gainMode,
  pureDirect,
  analogWarmth,
  autoGain,
  autoGainTrimDb,
  actualSampleRate,
  requestedSampleRate,
  outputLabel,
  rateChangePending,
  showLyrics,
  lyricsLoading,
  lyricsError,
  coverLoading,
  coverError,
  onSeek,
  onToggleLyrics,
  onDownloadCover,
  onReplaceCover,
  budsBattery = null,
  onSearchLyrics,
  onOpenLyricsApp,
  onSelectTrack,
  onStepTrack,
  onOpenAlbum,
}) => {
  const [failedCoverKeys, setFailedCoverKeys] = useState<Set<string>>(() => new Set());
  const [manualArtist, setManualArtist] = useState(
    track.artist === 'ARCHIVO LOCAL' ? '' : track.artist
  );
  const [manualTitle, setManualTitle] = useState(track.title);
  const [carousel3D, setCarousel3D] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(CAROUSEL_3D_STORAGE_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });

  // The record sheet: the album of the track on screen, listed inside the
  // panel instead of sending the reader down to the library tab.
  const [albumOpen, setAlbumOpen] = useState(false);
  const albumPanelRef = useRef<HTMLDivElement | null>(null);
  const albumListRef = useRef<HTMLDivElement | null>(null);
  const albumActiveRowRef = useRef<HTMLButtonElement | null>(null);

  const albumTracks = useMemo(() => {
    const normalize = (value: string) => value.trim().toLowerCase();
    const matches = (item: Track) =>
      normalize(item.album) === normalize(track.album) &&
      normalize(item.artist) === normalize(track.artist);
    // Library first: the queue may be a playlist holding three songs of the
    // record, and the sheet is meant to show the record.
    const fromLibrary = libraryTracks.filter(matches);
    if (fromLibrary.length > 0) return fromLibrary;
    const fromQueue = queueTracks.filter(matches);
    return fromQueue.length > 0 ? fromQueue : [track];
  }, [libraryTracks, queueTracks, track]);

  // Opening the sheet mid-album lands on the track playing, not on side A.
  useEffect(() => {
    if (!albumOpen) return;
    const list = albumListRef.current;
    const row = albumActiveRowRef.current;
    if (!list || !row) return;
    const listBox = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    list.scrollTop += rowBox.top - listBox.top - (listBox.height - rowBox.height) / 2;
  }, [albumOpen, track.id, albumTracks.length]);

  // The switch that opened the sheet unmounts with it, so the focus fell to the
  // body and a keyboard had to start over from the top of the document. The
  // sheet takes it on open and Tab walks straight into its rows.
  useEffect(() => {
    if (albumOpen) albumPanelRef.current?.focus();
  }, [albumOpen]);

  // The lyrics reader takes the chamber back when the deck asks for it.
  useEffect(() => {
    if (showLyrics) setAlbumOpen(false);
  }, [showLyrics]);

  // Live horizontal swipe/drag state for cover carousel & standard cover swipe
  const [dragOffsetX, setDragOffsetX] = useState<number>(0);
  const [isDraggingCover, setIsDraggingCover] = useState<boolean>(false);
  const [swipeDirection, setSwipeDirection] = useState<-1 | 1>(1);
  const dragStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    didDrag: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    didDrag: false,
  });

  const shouldReduceMotion = useReducedMotion();
  const {
    active: deepOledActive,
    preference: deepOledPreference,
    reason: deepOledReason,
    cyclePreference: cycleDeepOled,
  } = useDeepOled();
  const { t } = useI18n();
  // Honest rate label: the page only knows its own graph, never the DAC behind it.
  const computedRate = describePlaybackRate(track, actualSampleRate, requestedSampleRate);
  // While the graph is fading out to be rebuilt at another rate, the numbers on
  // screen still belong to the old graph: keep showing them instead of calling
  // the newcomer resampled before it has even been asked for its rate.
  const lastRateRef = useRef(computedRate);
  if (!rateChangePending) lastRateRef.current = computedRate;
  const rateReadout = rateChangePending ? lastRateRef.current : computedRate;
  // A resampled file is the one thing on this line the user may want to act on,
  // so it prints in the signal colour instead of the neutral text colour.
  const rateResampled = rateReadout.status === 'RESAMPLED';
  // Position printed under the clock. The deck owns the only seek control, so
  // this is a readout: a hairline of ink, no rail, no thumb, no hit area.
  const progressPct =
    isFinite(duration) && duration > 0
      ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
      : 0;
  // A swipe starts on the carousel container and ends with a click on whichever
  // card is under the finger; without this guard that click also changes track.
  const suppressCardClickUntilRef = useRef<number>(0);

  useEffect(() => {
    try {
      localStorage.setItem(CAROUSEL_3D_STORAGE_KEY, String(carousel3D));
    } catch {
      // ignore storage errors
    }
  }, [carousel3D]);

  useEffect(() => {
    setManualArtist(track.artist === 'ARCHIVO LOCAL' ? '' : track.artist);
    setManualTitle(track.title);
  }, [track.id, track.artist, track.title]);

  const syncedLines = useMemo(() => {
    if (!track.syncedLyrics) return [];
    return parseLrcLyrics(track.syncedLyrics);
  }, [track.syncedLyrics]);

  const activeLineIndex = useMemo(() => {
    if (syncedLines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < syncedLines.length; i++) {
      if (currentTime + 0.15 >= syncedLines[i].time) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [currentTime, syncedLines]);

  // The reader scrolls its own list (never the page) and lets go as soon as the
  // user scrolls by hand; the pill below re-arms it.
  const {
    listProps: lyricsListProps,
    activeRef: activeLyricRef,
    following: lyricsFollowing,
    resume: resumeLyricsFollow,
  } = useLyricsFollow({
    activeIndex: activeLineIndex,
    isPlaying: isPlaying && showLyrics,
    reducedMotion: Boolean(shouldReduceMotion),
    resetKey: track.id,
  });

  const plainLyrics = useMemo(() => {
    if (track.lyrics) return track.lyrics;
    if (track.syncedLyrics) return stripLrcTimestamps(track.syncedLyrics);
    return '';
  }, [track.lyrics, track.syncedLyrics]);

  const currentCoverKey = `${track.id}::${track.coverUrl ?? ''}`;
  const showCover = Boolean(track.coverUrl) && !failedCoverKeys.has(currentCoverKey);

  const deepOledReasonBadge =
    deepOledReason === 'battery'
      ? t.oled.deepOledBattery
      : deepOledReason === 'idle'
        ? t.oled.deepOledIdle
        : deepOledReason === 'hidden'
          ? t.oled.deepOledHidden
          : deepOledReason === 'manual'
            ? t.oled.deepOledManual
            : null;
  const deepOledTitle =
    deepOledPreference === 'on'
      ? t.oled.deepOledOn
      : deepOledPreference === 'off'
        ? t.oled.deepOledOff
        : t.oled.deepOledAuto;

  // The strip is one line of hardware readout, but not one long sentence: the
  // numbers are fixed width and the output name is the only part that can be
  // long, so it takes the remaining space and ends in an ellipsis instead of
  // being cut at both ends by a scroll mask. `AutoScrollText` used to carry the
  // whole line and, at 338px, "Lossy" came out as "ssy" and the device name
  // ended against the border.
  // A resampled file printed its rate twice: "lossy / 44 kHz · RESAMP
  // 44kHz→48kHz" spends eighteen characters saying 44→48k, and on a 338px
  // phone every one of them comes out of the output name beside it. The rate
  // field carries the arrow instead, so the strip says it once.
  const rateField = rateResampled
    ? `${track.bitDepth} / ${rateReadout.tag
        .replace(/^RESAMP\s+/i, '')
        .replace(/(\d+)\s*kHz\s*→\s*(\d+)\s*kHz/, '$1→$2k')}`
    : `${track.bitDepth} / ${track.sampleRate}`;

  const readoutCore = [
    rateField,
    deepOledActive
      ? `${isPlaying ? t.oled.deepOledStatus : t.oled.deepOledStandby}${
          deepOledReasonBadge ? ` · ${deepOledReasonBadge}` : ''
        }`
      : `${gainMode}${
          autoGain ? ` · AGC ${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)}dB` : ''
        }`,
  ].join('  ·  ');

  const readoutOut = outputLabel ? `OUT ${outputLabel}` : null;

  /*
   * The strip is bare print on the glass now -- no card, no frame -- so a line
   * wider than the bay can no longer end in an ellipsis. It travels instead:
   * the track holds the line twice and moves exactly one copy, so the second
   * lands where the first began and the loop has no seam. Measured rather than
   * guessed, because the length depends on the device name, the rate and the
   * gain all at once, and a marquee on a line that fits would be noise.
   */
  const readoutBoxRef = useRef<HTMLDivElement | null>(null);
  const readoutCopyRef = useRef<HTMLDivElement | null>(null);
  const [readoutLoop, setReadoutLoop] = useState<{ distance: number; duration: number } | null>(
    null
  );

  useEffect(() => {
    const box = readoutBoxRef.current;
    const copy = readoutCopyRef.current;
    if (!box || !copy) return;

    const measure = () => {
      if (shouldReduceMotion) {
        setReadoutLoop(null);
        return;
      }
      const distance = copy.offsetWidth;
      // 32px/s: the same walking pace AutoScrollText gives the titles, so the
      // strip and the deck's marquees read as one machine.
      setReadoutLoop(
        distance > box.clientWidth + 2
          ? { distance, duration: Math.max(9, distance / 32) }
          : null
      );
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(box);
    ro.observe(copy);
    return () => ro.disconnect();
  }, [readoutCore, readoutOut, shouldReduceMotion]);

  const readoutText = (
    <>
      <span
        className={`shrink-0 whitespace-nowrap ${
          deepOledActive || rateResampled ? 'text-[var(--signal)]' : 'text-white/90'
        }`}
      >
        {readoutCore}
      </span>
      {readoutOut && (
        <>
          <span aria-hidden="true" className="shrink-0 text-white/25">
            ·
          </span>
          <span className="shrink-0 whitespace-nowrap text-white/70">{readoutOut}</span>
        </>
      )}
    </>
  );

  // The two mode switches print at the free right end of each view's strip, not
  // in the audio readout row: together they took ~110px of that line and pushed
  // the readout into a third row, which the carousel then had to pay for. The
  // classic view has no strip to print them in, so it takes the compact pair
  // for the chamber's bottom-right corner: icon only, no labels.
  /**
   * One short readout for the earbuds: both buds, because a single number never
   * says which earbud is the low one. The case is only the fallback for a pair
   * that reports nothing while sitting in it. The glyph follows the weakest bud.
   */
  const budsReadout = (() => {
    if (!budsBattery) return null;
    const { left, right, caseBattery } = budsBattery;
    const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)));
    const reported = [left, right].filter((value): value is number => typeof value === 'number');
    if (reported.length === 0 && typeof caseBattery !== 'number') return null;

    const text =
      reported.length > 0
        ? `${t.settings.budsLeft} ${left === null ? '—' : clamp(left)} · ${t.settings.budsRight} ${
            right === null ? '—' : clamp(right)
          }`
        : `${t.settings.budsCase} ${clamp(caseBattery as number)}`;
    const weakest =
      reported.length > 0 ? Math.min(...reported.map(clamp)) : clamp(caseBattery as number);
    const Icon = weakest >= 65 ? BatteryFull : weakest >= 25 ? BatteryMedium : BatteryLow;
    const detail = [
      `${t.settings.budsLeft} ${left ?? '—'}%`,
      `${t.settings.budsRight} ${right ?? '—'}%`,
      `${t.settings.budsCase} ${caseBattery ?? '—'}%`,
    ].join(' · ');
    return { text, Icon, title: detail };
  })();

  const renderOledToggles = (compact = false) => (
    <>
      {cycleDeepOled && (
        <button
          type="button"
          onClick={cycleDeepOled}
          title={deepOledTitle}
          aria-label={deepOledTitle}
          aria-pressed={deepOledActive}
          className={`inline-flex items-center gap-[4px] px-[8px] py-[4px] rounded-md text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap border relative after:absolute after:content-[''] after:left-1/2 after:-top-[14px] after:h-11 after:w-11 after:-translate-x-1/2 ${
            deepOledActive
              ? 'bg-[var(--signal)]/20 border-[var(--signal)]/70 text-[var(--signal)]'
              : deepOledPreference === 'off'
                ? 'bg-black/40 border-white/10 text-neutral-500 hover:text-neutral-300'
                : 'bg-white/10 border-white/15 text-neutral-300 hover:bg-white/15'
          }`}
        >
          <MoonStar className="w-[12px] h-[12px] shrink-0" />
          {/* Icon only when the telemetry row is narrow: the label and the
              counter have to fit beside it. */}
          {!compact && <span className="@max-[420px]:hidden">OLED</span>}
        </button>
      )}

      {!showLyrics && (
        <button
          type="button"
          onClick={() => setAlbumOpen((prev) => !prev)}
          aria-pressed={albumOpen}
          aria-label={albumOpen ? t.oled.backToCover : t.oled.albumTracks}
          title={albumOpen ? t.oled.backToCover : t.oled.albumTracks}
          className={`inline-flex items-center gap-[4px] px-[8px] py-[4px] rounded-md text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap border relative after:absolute after:content-[''] after:left-1/2 after:top-0 after:h-11 after:w-11 after:-translate-x-1/2 ${
            albumOpen
              ? 'bg-[var(--signal)]/20 border-[var(--signal)]/70 text-[var(--signal)]'
              : 'bg-white/10 border-white/15 text-neutral-300 hover:bg-white/15'
          }`}
        >
          <ListMusic className="w-[12px] h-[12px] shrink-0" />
        </button>
      )}

      {!showLyrics && (
        <button
          type="button"
          onClick={() => setCarousel3D((prev) => !prev)}
          aria-pressed={carousel3D}
          aria-label={carousel3D ? t.oled.carouselDisable : t.oled.carouselEnable}
          className={`inline-flex items-center gap-[4px] px-[8px] py-[4px] rounded-md text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap border relative after:absolute after:content-[''] after:left-1/2 after:top-0 after:h-11 after:w-11 after:-translate-x-1/2 ${
            carousel3D
              ? deepOledActive
                ? 'bg-[var(--signal)]/80 border-[var(--signal)] text-white'
                : 'bg-[var(--signal)] border-[var(--signal)] text-[var(--signal-ink)] shadow-[0_0_12px_rgba(var(--signal-rgb),0.45)]'
              : 'bg-white/10 border-white/15 text-neutral-200 hover:bg-white/15'
          }`}
        >
          <Box className="w-[12px] h-[12px] shrink-0" />
          {!compact && <span className="@max-[420px]:hidden">3D</span>}
        </button>
      )}
    </>
  );

  const carouselQueue = queueTracks.length > 0 ? queueTracks : [track];
  const currentQueueIdx = Math.max(
    0,
    carouselQueue.findIndex((item) => item.id === track.id)
  );

  const carouselSlots = useMemo(() => {
    if (carouselQueue.length === 1) {
      return [{ offset: 0, item: carouselQueue[0] }];
    }
    const maxRadius = carouselQueue.length >= 5 ? 2 : 1;
    const offsets: number[] = [];
    for (let o = -maxRadius; o <= maxRadius; o++) {
      offsets.push(o);
    }
    return offsets.map((offset) => {
      const idx =
        (currentQueueIdx + offset + carouselQueue.length * 4) % carouselQueue.length;
      return { offset, item: carouselQueue[idx] };
    });
  }, [carouselQueue, currentQueueIdx]);

  const markCoverFailed = (key: string) => {
    setFailedCoverKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const triggerStep = (delta: -1 | 1) => {
    if (carouselQueue.length <= 1) return;
    setSwipeDirection(delta);
    onStepTrack(delta);
  };

  /**
   * Hold on a cover to open the record it belongs to. Touch and pen only: with a
   * mouse the same press starts a swipe, and a slow drag would jump pages.
   */
  const albumPressRef = useRef<{ timer: number | null; x: number; y: number } | null>(null);

  const cancelAlbumPress = () => {
    if (albumPressRef.current?.timer != null) {
      window.clearTimeout(albumPressRef.current.timer);
    }
    albumPressRef.current = null;
  };

  useEffect(() => cancelAlbumPress, []);

  const albumPressHandlers = (item: Track) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      // Inner controls keep their own presses; the card itself may be a button.
      const nested = (e.target as HTMLElement).closest('button, input, a');
      if (nested && nested !== e.currentTarget) return;
      cancelAlbumPress();
      const press = { timer: null as number | null, x: e.clientX, y: e.clientY };
      albumPressRef.current = press;
      press.timer = window.setTimeout(() => {
        albumPressRef.current = null;
        // The card stays where it is: this press opens the record instead of
        // tapping through to the next track.
        suppressCardClickUntilRef.current = performance.now() + 900;
        onOpenAlbum({ album: item.album, artist: item.artist });
      }, ALBUM_PRESS_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const press = albumPressRef.current;
      if (!press) return;
      if (Math.abs(e.clientX - press.x) > 10 || Math.abs(e.clientY - press.y) > 10) {
        cancelAlbumPress();
      }
    },
    onPointerUp: cancelAlbumPress,
    onPointerCancel: cancelAlbumPress,
  });

  // The classic cover carries the swipe handlers itself, so its own press is
  // merged into them instead of replacing them.
  const classicCoverPress = albumPressHandlers(track);

  const handleCoverPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, input, a')) return;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      didDrag: false,
    };
    setIsDraggingCover(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unavailable
    }
  };

  const handleCoverPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.didDrag && Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.85) {
      state.didDrag = true;
      // The container captured the pointer, so the cover under the finger never
      // sees this move: the album timer has to be stopped from here or a swipe
      // opens the record a moment later.
      cancelAlbumPress();
    }
    if (state.didDrag) {
      const clamped = Math.max(-150, Math.min(150, dx));
      setDragOffsetX(clamped);
    }
  };

  const finishCoverDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (state.pointerId !== e.pointerId) return;
    // Same reason as the move: this press ends here, so the cover cannot be
    // still waiting to become a press-and-hold.
    cancelAlbumPress();
    const dx = e.clientX - state.startX;
    const elapsed = Math.max(1, performance.now() - state.startTime);
    const velocity = dx / elapsed; // px per ms

    if (state.didDrag) {
      suppressCardClickUntilRef.current = performance.now() + 350;
    }
    if (state.didDrag && (dx <= -36 || velocity <= -0.35)) {
      triggerStep(1);
    } else if (state.didDrag && (dx >= 36 || velocity >= 0.35)) {
      triggerStep(-1);
    }

    dragStateRef.current.pointerId = null;
    dragStateRef.current.didDrag = false;
    setIsDraggingCover(false);
    setDragOffsetX(0);
  };

  return (
    <div
      dir="ltr"
      className="oled-screen relative bg-[#F2F3F5] dark:bg-[#191B22] px-[8px] pt-1.5 pb-1 select-none transition-colors duration-200"
    >
      {/* Stepped Chamfered OLED Chamber with deep recessed glass inset shadow (Pitch-black in Deep OLED) */}
      <div
        data-oled-crt
        className={`oled-panel relative text-white overflow-hidden transition-colors duration-300 ${
          deepOledActive
            ? 'bg-black shadow-none'
            : 'bg-gradient-to-b from-[#060708] via-[#090A0C] to-[#0D0E12] shadow-[inset_0_18px_40px_rgba(0,0,0,0.98),inset_0_-12px_28px_rgba(0,0,0,0.88),inset_0_0_0_2px_rgba(255,255,255,0.22)]'
        }`}
        style={{
          clipPath:
            'polygon(0% 18px, 18px 0%, calc(100% - 18px) 0%, 100% 18px, 100% 34%, calc(100% - 12px) 40%, calc(100% - 12px) 68%, 100% 74%, 100% 100%, 44% 100%, 38% calc(100% - 14px), 10px calc(100% - 14px), 0% calc(100% - 24px), 0% 56%, 10px 50%, 10px 30%, 0% 24%)',
        }}
      >
        {/* Subtle inner architectural hairline border */}
        <svg
          className={`pointer-events-none absolute inset-0 w-full h-full transition-opacity duration-300 ${
            deepOledActive ? 'opacity-0' : 'opacity-20'
          }`}
          preserveAspectRatio="none"
          viewBox="0 0 360 400"
          fill="none"
        >
          <path
            d="M 8 24 L 22 8 L 338 8 L 352 24 L 352 132 L 340 154 L 340 272 L 352 294 L 352 392 L 160 392 L 138 378 L 16 378 L 8 368 L 8 220 L 18 198 L 18 122 L 8 100 Z"
            stroke="white"
            strokeWidth="1"
          />
        </svg>

        {/* No sm: floor or padding: they were the desktop box, and with the
            bounding applied at every width a 364px floor is the thing that
            clipped the bay inside a 242px panel. */}
        <div
          className={`oled-bay relative z-10 px-[23px] pt-3 pb-4 flex flex-col justify-between min-h-0 ${
            !showLyrics && !carousel3D ? 'oled-bay--classic' : ''
          }`}
        >
          {/* Top Row: one line of print, numbers first, the output name after.
              No card and no frame: it is painted on the glass, so when the line
              does not fit it loops instead of being cut. */}
          <div
            ref={readoutBoxRef}
            className={`relative w-full min-w-0 overflow-hidden font-mono text-[10px] leading-tight tabular-nums ${
              readoutLoop ? 'hifi-autoscroll-mask' : ''
            }`}
            title={readoutOut ? `${readoutCore}  ·  ${readoutOut}` : rateReadout.title}
          >
            <div
              className={`flex w-max items-baseline py-0.5 ${readoutLoop ? 'oled-readout-loop' : ''}`}
              style={
                readoutLoop
                  ? ({
                      '--readout-distance': `-${readoutLoop.distance}px`,
                      '--readout-duration': `${readoutLoop.duration.toFixed(2)}s`,
                    } as React.CSSProperties)
                  : undefined
              }
            >
              <div ref={readoutCopyRef} className="flex shrink-0 items-baseline gap-1.5 pr-2">
                {readoutText}
              </div>
              {readoutLoop && (
                <div aria-hidden="true" className="flex shrink-0 items-baseline gap-1.5 pr-2">
                  {readoutText}
                </div>
              )}
            </div>
          </div>

          {/* Record sheet: the album of the cover on screen, printed inside the
              panel so the library tab below never has to open. */}
          {albumOpen ? (
            <div
              ref={albumPanelRef}
              tabIndex={-1}
              className={`oled-album relative my-2.5 flex-1 flex flex-col min-h-0 rounded-xl border border-white/12 p-2.5 outline-none ${
                deepOledActive ? 'bg-black' : 'bg-[#0D0F14]/90'
              }`}
            >
              <div className="flex items-start justify-between gap-2 pb-2 mb-1.5 border-b border-white/10 shrink-0">
                <div className="flex items-start gap-2 min-w-0">
                  <ListMusic className="w-3.5 h-3.5 text-[var(--signal)] shrink-0 mt-px" />
                  <div className="min-w-0">
                    <p className="font-mono text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--signal)] truncate">
                      {t.oled.albumTracks}
                    </p>
                    <p className="font-display text-[13px] font-bold uppercase leading-tight text-white truncate">
                      {track.album}
                    </p>
                    <p className="font-mono text-[9px] text-neutral-400 truncate">
                      {track.artist} · {albumTracks.length}{' '}
                      {albumTracks.length === 1 ? t.lib.trackSingle : t.lib.trackPlural}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAlbumOpen(false)}
                  aria-label={t.oled.backToCover}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/10 hover:bg-white/15 text-[10px] font-medium text-neutral-200 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                  <span className="max-[340px]:hidden">{t.oled.coverShort}</span>
                </button>
              </div>

              <div
                ref={albumListRef}
                className="flex-1 min-h-0 overflow-y-auto hw-scroll pr-1 -mr-1"
              >
                <div className="space-y-0.5">
                  {albumTracks.map((item, idx) => {
                    const isCurrent = item.id === track.id;
                    return (
                      <button
                        key={item.id}
                        ref={isCurrent ? albumActiveRowRef : undefined}
                        type="button"
                        onClick={() => onSelectTrack(item.id)}
                        aria-current={isCurrent ? 'true' : undefined}
                        className={`w-full flex items-center gap-2 rounded-md px-1.5 py-[5px] text-left transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-[var(--signal)]/20 text-white'
                            : 'text-neutral-400 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <span
                          className={`w-4 shrink-0 text-right font-mono text-[9px] tabular-nums ${
                            isCurrent ? 'text-[var(--signal)]' : 'text-neutral-600'
                          }`}
                        >
                          {String(item.trackNo ?? idx + 1).padStart(2, '0')}
                        </span>
                        <span
                          className={`min-w-0 flex-1 truncate text-[11px] leading-tight ${
                            isCurrent ? 'font-semibold' : 'font-medium'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] tabular-nums text-neutral-500">
                          {formatTime(item.duration)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : showLyrics ? (
            <div
              className={`oled-lyrics relative my-2.5 flex-1 flex flex-col min-h-[208px] max-h-[222px] rounded-xl border border-white/12 p-3 ${
                deepOledActive ? 'bg-black' : 'bg-[#0D0F14]/90'
              }`}
            >
              {/* Compact OLED Lyrics Top Strip */}
              <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-white/10">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-3.5 h-3.5 text-[var(--signal)] shrink-0" />
                  <span className="font-mono text-[10px] text-neutral-300 truncate">
                    {track.lyricsSource === 'offline'
                      ? t.oled.lyricsOffline
                      : track.lyricsSource === 'online'
                        ? `${t.oled.lyricsOnline}${syncedLines.length > 0 ? ' (LRC)' : ''}`
                        : t.oled.lyricsSearching}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {renderOledToggles()}
                  <button
                    type="button"
                    onClick={onToggleLyrics}
                    aria-label={t.oled.backToCover}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/10 hover:bg-white/15 text-[10px] font-medium text-neutral-200 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                    <span>{t.oled.coverShort}</span>
                  </button>
                </div>
              </div>

              {/* Scrollable Lyrics Content */}
              <div {...lyricsListProps} className="flex-1 overflow-y-auto hw-scroll pr-1 select-text">
                {lyricsLoading ? (
                  <div className="h-full min-h-[140px] flex flex-col items-center justify-center gap-2 text-center">
                    <Loader2 className="w-5 h-5 text-[var(--signal)] animate-spin" />
                    <span className="text-xs text-neutral-300">
                      {t.oled.searchingLyrics}
                    </span>
                  </div>
                ) : syncedLines.length > 0 ? (
                  <div className="space-y-1">
                    {syncedLines.map((line, idx) => {
                      const isActive = idx === activeLineIndex;
                      return (
                        <button
                          key={`${line.time}-${idx}`}
                          ref={isActive ? activeLyricRef : undefined}
                          type="button"
                          onClick={() => onSeek(line.time)}
                          className={`w-full text-left px-2 py-1 rounded-md transition-colors cursor-pointer text-[12px] leading-snug flex items-start gap-2 ${
                            isActive
                              ? 'bg-[var(--signal)]/20 text-white font-semibold'
                              : idx < activeLineIndex
                                ? 'text-neutral-400 hover:text-neutral-200'
                                : 'text-neutral-500 hover:text-neutral-200'
                          }`}
                        >
                          <span
                            className={`w-1 h-3.5 rounded-full mt-0.5 shrink-0 ${
                              isActive ? 'bg-[var(--signal)]' : 'bg-transparent'
                            }`}
                          />
                          <span>{line.text}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : plainLyrics ? (
                  <div className="whitespace-pre-line text-[12px] leading-relaxed text-neutral-200">
                    {plainLyrics}
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      onSearchLyrics(manualArtist.trim(), manualTitle.trim());
                    }}
                    className="flex flex-col gap-2 py-1"
                  >
                    <p className="text-[11px] text-neutral-300 leading-snug">
                      {lyricsError || t.oled.noAutoLyrics}
                    </p>
                    <input
                      type="text"
                      value={manualArtist}
                      onChange={(e) => setManualArtist(e.target.value)}
                      placeholder={t.oled.artist}
                      aria-label={t.oled.artist}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/15 text-[11px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-[var(--signal)]"
                    />
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={manualTitle}
                        onChange={(e) => setManualTitle(e.target.value)}
                        placeholder={t.oled.songTitle}
                        aria-label={t.oled.songTitle}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/15 text-[11px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-[var(--signal)]"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                      >
                        <Search className="w-3 h-3" />
                        <span>{t.oled.search}</span>
                      </button>
                    </div>
                    {/* Nothing integrated and nothing found: the held Lyrics key
                        is invisible on touch, so the app gets a visible way in. */}
                    {onOpenLyricsApp && (
                      <button
                        type="button"
                        onClick={onOpenLyricsApp}
                        className="inline-flex items-center justify-center gap-1.5 w-full px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-neutral-100 transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{t.oled.openInLyricsApp}</span>
                      </button>
                    )}
                  </form>
                )}
              </div>

              {!lyricsFollowing && syncedLines.length > 0 && (
                <button
                  type="button"
                  onClick={resumeLyricsFollow}
                  className="absolute bottom-1.5 left-1/2 z-20 -translate-x-1/2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#0B0D12]/95 border border-[var(--signal)]/60 text-[9px] font-mono font-semibold tracking-wider text-[var(--signal)] shadow-[0_6px_16px_rgba(0,0,0,0.7)] hover:bg-[var(--signal)] hover:text-[var(--signal-ink)] transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-3 h-3" />
                  <span>{t.oled.followLive}</span>
                </button>
              )}
            </div>
          ) : carousel3D ? (
            /* Center Hero: Interactive 3D CoverFlow Carousel (Swipe or Tap Side Covers) */
            <div className="oled-stage my-1 flex flex-col justify-between min-h-[204px]">
              <div
                onPointerDown={handleCoverPointerDown}
                onPointerMove={handleCoverPointerMove}
                onPointerUp={finishCoverDrag}
                onPointerCancel={finishCoverDrag}
                aria-label={t.oled.carouselEnable}
                className={`oled-track relative h-[200px] w-full flex items-center justify-center overflow-visible touch-pan-y ${
                  isDraggingCover ? 'cursor-grabbing' : 'cursor-grab'
                }`}
                style={{
                  perspective: shouldReduceMotion || deepOledActive ? 'none' : '920px',
                  transformStyle: 'preserve-3d',
                }}
              >
                {carouselSlots.map(({ offset, item }) => {
                  const isCenter = offset === 0;
                  const itemCoverKey = `${item.id}::${item.coverUrl ?? ''}`;
                  const itemHasCover =
                    Boolean(item.coverUrl) && !failedCoverKeys.has(itemCoverKey);

                  // Continuous 3D CoverFlow math reacting live to swipe dragOffsetX
                  // Spacing follows the card size: the covers grew, and a fixed
                  // 94px step would bury the neighbours behind the centre one.
                  const progress = offset + dragOffsetX / 130;
                  const absProgress = Math.abs(progress);
                  const translateX = progress * 104;
                  const translateZ = shouldReduceMotion || deepOledActive ? 0 : -absProgress * 100;
                  const rotateY =
                    shouldReduceMotion || deepOledActive
                      ? 0
                      : Math.max(-52, Math.min(52, -progress * 38));
                  const scale = Math.max(0.64, 1 - absProgress * 0.21);
                  const opacity = Math.max(0, 1 - absProgress * 0.36);
                  const zIndex = Math.round(30 - absProgress * 8);

                  const cardBody = (
                    <>
                      <div
                        className={`w-full h-full overflow-hidden relative transition-shadow duration-200 ${
                          deepOledActive
                            ? isCenter
                              ? 'bg-black border border-white/20'
                              : 'bg-black border border-white/10'
                            : isCenter
                              ? 'bg-[#13151B] border border-white/25 shadow-[0_18px_36px_rgba(0,0,0,0.9),0_0_24px_rgba(var(--signal-rgb),0.16),inset_0_1px_0_rgba(255,255,255,0.22)]'
                              : 'bg-[#13151B] border border-white/15 shadow-[0_12px_24px_rgba(0,0,0,0.8)]'
                        }`}
                        style={{
                          clipPath:
                            'polygon(12px 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%, 0 12px)',
                        }}
                      >
                        {itemHasCover ? (
                          <>
                          <img
                            src={item.coverUrl}
                            alt={`${t.oled.coverAlt} ${item.title} — ${item.album}`}
                            referrerPolicy="no-referrer"
                            draggable={false}
                            onError={() => markCoverFailed(itemCoverKey)}
                            className={`w-full h-full object-cover block select-none pointer-events-none ${
                              deepOledActive ? 'opacity-85' : ''
                            }`}
                          />
                          {/* A cover already exists: this asks for another one
                              instead of fetching the first hit again. */}
                          {isCenter && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onReplaceCover();
                              }}
                              disabled={coverLoading}
                              title={t.oled.replaceCover}
                              aria-label={t.oled.replaceCover}
                              className="absolute top-1.5 right-1.5 z-10 p-1.5 rounded-md bg-black/60 border border-white/25 text-white/80 hover:text-white hover:bg-black/80 disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              {coverLoading ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                            </button>
                          )}
                          {isCenter && coverError && (
                            <span className="absolute bottom-1 left-1.5 z-10 max-w-[calc(100%-12px)] truncate rounded bg-black/70 px-1.5 py-0.5 text-[8px] text-neutral-300">
                              {coverError}
                            </span>
                          )}
                          </>
                        ) : (
                          <div
                            className={`w-full h-full flex flex-col items-center justify-center p-2 text-center pb-6 ${
                              deepOledActive
                                ? 'bg-black'
                                : 'bg-gradient-to-br from-[#191C24] via-[#0E1015] to-[#08090C]'
                            }`}
                          >
                            <div className="w-10 h-10 rounded-full border border-white/15 flex items-center justify-center mb-1.5">
                              {isCenter && coverLoading ? (
                                <Loader2 className="w-5 h-5 text-[var(--signal)] animate-spin" />
                              ) : (
                                <Disc3
                                  className={`w-6 h-6 text-[var(--signal)] ${
                                    isCenter && isPlaying && !shouldReduceMotion && !deepOledActive
                                      ? 'animate-spin'
                                      : ''
                                  }`}
                                  style={{ animationDuration: '6s' }}
                                />
                              )}
                            </div>
                            {isCenter && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDownloadCover();
                                }}
                                disabled={coverLoading}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-[var(--signal-ink)] text-[9px] font-semibold transition-colors cursor-pointer shadow-sm"
                              >
                                <CloudDownload className="w-2.5 h-2.5 shrink-0" />
                                <span className="whitespace-nowrap">
                                  {coverLoading ? t.oled.searchingShort : t.oled.downloadShort}
                                </span>
                              </button>
                            )}
                            {isCenter && coverError && (
                              <span className="mt-1 text-[9px] text-neutral-400 leading-tight line-clamp-1">
                                {coverError}
                              </span>
                            )}
                          </div>
                        )}

                        <CoverAlbumLabel text={item.album} src={item.coverUrl} />
                      </div>

                      {isCenter && (
                        <>
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-[var(--signal)]"
                          />
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-[var(--signal)]"
                          />
                        </>
                      )}
                    </>
                  );

                  if (isCenter) {
                    return (
                      <motion.div
                        key={`${item.id}-${offset}`}
                        {...albumPressHandlers(item)}
                        title={t.oled.albumHoldHint}
                        animate={{
                          x: translateX,
                          z: translateZ,
                          rotateY,
                          scale,
                          opacity,
                        }}
                        transition={
                          isDraggingCover || shouldReduceMotion
                            ? { duration: 0 }
                            : { type: 'spring', stiffness: 320, damping: 28, mass: 0.75 }
                        }
                        style={{
                          zIndex,
                          transformStyle: 'preserve-3d',
                        }}
                        className="oled-cover absolute select-none"
                      >
                        {cardBody}
                      </motion.div>
                    );
                  }

                  return (
                    <motion.button
                      key={`${item.id}-${offset}`}
                      type="button"
                      {...albumPressHandlers(item)}
                      onClick={() => {
                        if (dragStateRef.current.didDrag) return;
                        if (performance.now() < suppressCardClickUntilRef.current) return;
                        setSwipeDirection(offset > 0 ? 1 : -1);
                        onSelectTrack(item.id);
                      }}
                      aria-label={`${t.oled.switchToTrack} ${item.title}. ${t.oled.albumHoldHint}`}
                      title={t.oled.albumHoldHint}
                      animate={{
                        x: translateX,
                        z: translateZ,
                        rotateY,
                        scale,
                        opacity,
                      }}
                      transition={
                        isDraggingCover || shouldReduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 320, damping: 28, mass: 0.75 }
                      }
                      style={{
                        zIndex,
                        transformStyle: 'preserve-3d',
                      }}
                      className="oled-cover absolute cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] select-none p-0 border-0 bg-transparent text-left"
                    >
                      {cardBody}
                    </motion.button>
                  );
                })}

                {/* Quick side step buttons for non-touch convenience */}
                {carouselQueue.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => triggerStep(-1)}
                      aria-label={t.oled.carouselPrev}
                      className="absolute left-0 z-40 w-7 h-9 border-0 bg-transparent text-white/85 hover:text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] after:absolute after:content-[''] after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerStep(1)}
                      aria-label={t.oled.carouselNext}
                      className="absolute right-0 z-40 w-7 h-9 border-0 bg-transparent text-white/85 hover:text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] after:absolute after:content-[''] after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              {/* Compact 3D Carousel DSP Telemetry Strip. The library index
                  used to head this row; it said nothing the sheet below does
                  not, and the label now owns the whole left end. */}
              <div className="@container shrink-0 flex items-center justify-between gap-[8px] px-[4px] pt-1.5 border-t border-white/10 overflow-hidden">
                <div className="flex flex-1 items-center min-w-0 gap-[6px]">
                  {budsReadout && (
                    <span
                      title={budsReadout.title}
                      aria-label={budsReadout.title}
                      className="inline-flex items-center gap-[4px] shrink-0 whitespace-nowrap font-mono text-[9px] tabular-nums text-[var(--signal)]"
                    >
                      <budsReadout.Icon className="w-[12px] h-[12px] shrink-0" />
                      <span className="whitespace-nowrap">{budsReadout.text}</span>
                    </span>
                  )}
                  {/* The label is the row's only give: without min-w-0 + truncate
                      it kept its intrinsic width, overflowed and printed its
                      glyphs on top of the queue counter ("DIRECT BYPAS016").
                      A width breakpoint was the wrong tool for that: the deck on
                      a Fold is narrower than any threshold worth guessing, so the
                      label simply steps aside whenever the buds report battery
                      and the readout takes the row. */}
                  {!budsReadout && (
                    <span className="min-w-0 truncate font-mono text-[9px] text-[var(--signal)]">
                      {pureDirect
                        ? t.oled.directBypass
                        : analogWarmth
                          ? t.oled.analogWarmth
                          : t.oled.tenBandDsp}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-[8px] shrink-0">
                  {carouselQueue.length > 1 && (
                    <div
                      /* Decorative queue dots: the first thing to go when the
                         row cannot pay for the label and the counter. */
                      className="flex items-center gap-1 @max-[420px]:hidden"
                      aria-hidden="true"
                    >
                      {carouselQueue.slice(0, 7).map((qTrack) => {
                        const active = qTrack.id === track.id;
                        return (
                          <span
                            key={qTrack.id}
                            className={`h-1 rounded-full transition-all duration-200 ${
                              active ? 'w-3.5 bg-[var(--signal)]' : 'w-1 bg-white/25'
                            }`}
                          />
                        );
                      })}
                      {carouselQueue.length > 7 && (
                        <span className="font-mono text-[9px] text-neutral-400 tabular-nums ml-0.5">
                          +{carouselQueue.length - 7}
                        </span>
                      )}
                    </div>
                  )}

                  <span className="font-mono text-[9px] text-neutral-400 tabular-nums whitespace-nowrap">
                    {currentQueueIdx + 1}/{carouselQueue.length}
                  </span>

                  <div className="flex items-center gap-[6px]">{renderOledToggles()}</div>
                </div>
              </div>
            </div>
          ) : (
            /* Center Hero (Classic Mode): Prominent Swipeable Album Cover Art + Geometric Track Stencil */
            <div className="oled-classic my-3.5 flex items-center justify-center">
              {/* Album / Track Artwork Frame (also swipeable with 3D tilt) */}
              <motion.div
                title={t.oled.albumHoldHint}
                onPointerDown={(e) => {
                  classicCoverPress.onPointerDown(e);
                  handleCoverPointerDown(e);
                }}
                onPointerMove={(e) => {
                  classicCoverPress.onPointerMove(e);
                  handleCoverPointerMove(e);
                }}
                onPointerUp={(e) => {
                  classicCoverPress.onPointerUp();
                  finishCoverDrag(e);
                }}
                onPointerCancel={(e) => {
                  classicCoverPress.onPointerCancel();
                  finishCoverDrag(e);
                }}
                animate={
                  shouldReduceMotion || deepOledActive
                    ? { opacity: 1 }
                    : {
                        x: dragOffsetX * 0.45,
                        rotateY: Math.max(-24, Math.min(24, dragOffsetX * 0.2)),
                      }
                }
                transition={
                  isDraggingCover
                    ? { duration: 0 }
                    : { type: 'spring', stiffness: 360, damping: 28 }
                }
                style={{ perspective: deepOledActive ? 'none' : 700 }}
                className={`oled-cover-hero relative w-[184px] h-[184px] shrink-0 touch-pan-y ${
                  deepOledActive ? '' : 'drop-shadow-[0_14px_24px_rgba(0,0,0,0.85)]'
                } ${isDraggingCover ? 'cursor-grabbing' : 'cursor-grab'}`}
              >
                <div
                  className={`w-full h-full border overflow-hidden relative ${
                    deepOledActive
                      ? 'bg-black border-white/15'
                      : 'bg-[#13151B] border-white/20 shadow-[0_16px_34px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.2)]'
                  }`}
                  style={{
                    clipPath:
                      'polygon(14px 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%, 0 14px)',
                  }}
                >
                  <AnimatePresence mode="wait" custom={swipeDirection}>
                    {showCover ? (
                      <motion.img
                        key={currentCoverKey}
                        src={track.coverUrl}
                        alt={`${t.oled.coverAlt} ${track.title} — ${track.album}`}
                        referrerPolicy="no-referrer"
                        draggable={false}
                        onError={() => markCoverFailed(currentCoverKey)}
                        initial={
                          shouldReduceMotion || deepOledActive
                            ? { opacity: 1 }
                            : { opacity: 0, x: swipeDirection * 24, rotateY: swipeDirection * -16, scale: 0.96 }
                        }
                        animate={{ opacity: 1, x: 0, rotateY: 0, scale: 1 }}
                        exit={
                          shouldReduceMotion || deepOledActive
                            ? { opacity: 0 }
                            : { opacity: 0, x: swipeDirection * -24, rotateY: swipeDirection * 16, scale: 0.95 }
                        }
                        transition={{ duration: deepOledActive ? 0.08 : 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className={`w-full h-full object-cover block select-none pointer-events-none ${
                          deepOledActive ? 'opacity-85' : ''
                        }`}
                      />
                    ) : (
                      <motion.div
                        key={`fallback-${track.id}`}
                        initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className={`w-full h-full flex flex-col items-center justify-center p-2.5 text-center pb-7 ${
                          deepOledActive
                            ? 'bg-black'
                            : 'bg-gradient-to-br from-[#191C24] via-[#0E1015] to-[#08090C]'
                        }`}
                      >
                        <div className="w-12 h-12 rounded-full border border-white/15 flex items-center justify-center relative mb-2">
                          {coverLoading ? (
                            <Loader2 className="w-6 h-6 text-[var(--signal)] animate-spin" />
                          ) : (
                            <Disc3
                              className={`w-7 h-7 text-[var(--signal)] ${
                                isPlaying && !shouldReduceMotion && !deepOledActive ? 'animate-spin' : ''
                              }`}
                              style={{ animationDuration: '6s' }}
                            />
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={onDownloadCover}
                          disabled={coverLoading}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-[var(--signal-ink)] text-[10px] font-semibold transition-colors cursor-pointer shadow-sm"
                        >
                          <CloudDownload className="w-3 h-3 shrink-0" />
                          <span className="whitespace-nowrap">
                            {coverLoading ? t.oled.searchingShort : t.oled.downloadCover}
                          </span>
                        </button>
                        {coverError && (
                          <span className="mt-1 text-[9px] text-neutral-400 leading-tight line-clamp-1">
                            {coverError}
                          </span>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <CoverAlbumLabel text={track.album} src={track.coverUrl} />
                </div>

                {/* Chamfered orange corner index bracket */}
                <div className="pointer-events-none absolute -top-1 -left-1 w-3.5 h-3.5 border-t-2 border-l-2 border-[var(--signal)]" />
                <div className="pointer-events-none absolute -bottom-1 -right-1 w-3.5 h-3.5 border-b-2 border-r-2 border-[var(--signal)]" />
              </motion.div>

              {/* The right column that carried the DSP path and the two view
                  switches is gone: with a 243px cover in a 275px row it was
                  17px wide, so "DIRECT BYPASS" and both switches printed past
                  the glass. The path label is dropped and the switches live in
                  the strip below the cover (see the next block). */}
            </div>
          )}

          {/* Classic view: the three view switches ride a strip at the right
              end of the chamber, the same place the carousel prints them, and
              it is the bay's last row so the buttons sit on the glass's bottom
              edge: no padding under them, the cover takes everything above. */}
          {!showLyrics && !carousel3D && !albumOpen && (
            <div className="oled-classic-strip shrink-0 flex items-center justify-end px-[4px] border-t border-white/10 overflow-hidden">
              <div className="flex items-center gap-[6px]">{renderOledToggles(true)}</div>
            </div>
          )}

          {/* Timecode readout only: the seek slider moved under the transport
              buttons in the deck, so the screen reports state and the deck owns
              the single control. The rule under the clock is that state drawn:
              one hairline of ink, square ends, no thumb, nothing to grab. */}
          <div className="oled-clock relative flex items-end justify-end w-full px-1 pb-[3px] h-5">
            <div className="font-display text-[15px] font-bold leading-none tabular-nums text-white">
              {formatTime(currentTime)}
              <span className="ml-1 font-mono text-[11px] font-medium text-neutral-500">
                / {formatTime(duration)}
              </span>
            </div>
            {/* Pinned out of flow so the clock can never squeeze it away. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-1 bottom-px h-px overflow-hidden bg-white/[0.14]"
            >
              <span
                className="absolute inset-y-0 left-0 bg-[var(--signal)] transition-[width] duration-150 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

