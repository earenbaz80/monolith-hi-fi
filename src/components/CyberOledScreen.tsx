import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Disc3,
  FileText,
  Loader2,
  MoonStar,
  Search,
  X,
} from 'lucide-react';
import { GainMode, Track } from '../types/audio';
import { useDeepOled } from '../context/DeepOledContext';
import { useI18n } from '../context/LanguageContext';
import { parseLrcLyrics, stripLrcTimestamps } from '../utils/audioMetadata';
import { themeSignal } from '../utils/theme';
import { AutoScrollText } from './AutoScrollText';

interface CyberOledScreenProps {
  track: Track;
  queueTracks: Track[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  gainMode: GainMode;
  pureDirect: boolean;
  analogWarmth: boolean;
  autoGain: boolean;
  autoGainTrimDb: number;
  actualSampleRate: number;
  showLyrics: boolean;
  lyricsLoading: boolean;
  lyricsError: string | null;
  coverLoading: boolean;
  coverError: string | null;
  getSpectrumData: () => Uint8Array;
  onSeek: (seconds: number) => void;
  onToggleLyrics: () => void;
  onDownloadCover: () => void;
  onSearchLyrics: (artist: string, title: string) => void;
  onSelectTrack: (trackId: string) => void;
  onStepTrack: (delta: -1 | 1) => void;
}

function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const CAROUSEL_3D_STORAGE_KEY = 'monolith-carousel-3d-v1';

export const CyberOledScreen: React.FC<CyberOledScreenProps> = ({
  track,
  queueTracks,
  isPlaying,
  currentTime,
  duration,
  gainMode,
  pureDirect,
  analogWarmth,
  autoGain,
  autoGainTrimDb,
  actualSampleRate,
  showLyrics,
  lyricsLoading,
  lyricsError,
  coverLoading,
  coverError,
  getSpectrumData,
  onSeek,
  onToggleLyrics,
  onDownloadCover,
  onSearchLyrics,
  onSelectTrack,
  onStepTrack,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peaksRef = useRef<number[]>(new Array(36).fill(0));
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);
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
  const lastSpectrumDrawRef = useRef<number>(0);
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

  useEffect(() => {
    let rafId = 0;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const render = (now: number) => {
      if (deepOledActive && isPlaying && now - lastSpectrumDrawRef.current < 165) {
        rafId = window.requestAnimationFrame(render);
        return;
      }
      lastSpectrumDrawRef.current = now;

      const dpr = deepOledActive ? 1 : window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width > 0 && height > 0) {
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
        }

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);

        const data = getSpectrumData();
        const barCount = 36;
        const gap = 3;
        const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);
        // Canvas cannot resolve CSS variables, so the scheme accent comes resolved.
        const accentColor = themeSignal();

        for (let i = 0; i < barCount; i++) {
          const binIndex = Math.min(data.length - 1, Math.floor(Math.pow(i / barCount, 1.35) * 64));
          const raw = isPlaying ? data[binIndex] / 255 : 0.04;
          const barH = Math.max(2, raw * (height - 6));

          if (deepOledActive) {
            const x = i * (barWidth + gap);
            const y = height - barH;
            ctx.fillStyle = raw > 0.68 ? accentColor : 'rgba(255, 255, 255, 0.36)';
            ctx.fillRect(x, y, barWidth, barH);
          } else {
            if (barH > peaksRef.current[i]) {
              peaksRef.current[i] = barH;
            } else {
              peaksRef.current[i] = Math.max(2, peaksRef.current[i] - 0.55);
            }

            const x = i * (barWidth + gap);
            const y = height - barH;

            ctx.fillStyle = raw > 0.68 ? accentColor : 'rgba(255, 255, 255, 0.85)';
            ctx.fillRect(x, y, barWidth, barH);

            const peakY = Math.max(1, height - peaksRef.current[i] - 2);
            ctx.fillStyle = accentColor;
            ctx.fillRect(x, peakY, barWidth, 1.5);
          }
        }

        ctx.restore();
      }

      // A paused analyser redraws the same static frame, so stop the loop and
      // let the isPlaying dependency restart it. Keeping 60 fps alive while
      // paused drains battery on phones for no visual benefit.
      if (!isPlaying) {
        return;
      }
      rafId = window.requestAnimationFrame(render);
    };

    lastSpectrumDrawRef.current = 0;
    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [deepOledActive, getSpectrumData, isPlaying]);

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

  useEffect(() => {
    if (showLyrics && isPlaying && activeLineIndex >= 0 && activeLyricRef.current) {
      activeLyricRef.current.scrollIntoView({
        behavior: shouldReduceMotion ? 'auto' : 'smooth',
        block: 'center',
      });
    }
  }, [activeLineIndex, isPlaying, shouldReduceMotion, showLyrics]);

  const plainLyrics = useMemo(() => {
    if (track.lyrics) return track.lyrics;
    if (track.syncedLyrics) return stripLrcTimestamps(track.syncedLyrics);
    return '';
  }, [track.lyrics, track.syncedLyrics]);

  const now = new Date();
  const dayStr = t.oled.days[now.getDay()];
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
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
    }
    if (state.didDrag) {
      const clamped = Math.max(-150, Math.min(150, dx));
      setDragOffsetX(clamped);
    }
  };

  const finishCoverDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (state.pointerId !== e.pointerId) return;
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
    <div dir="ltr" className="relative bg-[#F2F3F5] dark:bg-[#191B22] px-2 pt-1.5 pb-1 select-none transition-colors duration-200">
      {/* Stepped Chamfered OLED Chamber with deep recessed glass inset shadow (Pitch-black in Deep OLED) */}
      <div
        data-oled-crt
        className={`relative text-white overflow-hidden transition-colors duration-300 ${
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

        <div className="oled-bay relative z-10 px-5 sm:px-6 pt-5 pb-6 flex flex-col justify-between min-h-[364px]">
          {/* Top Row: Geometric Day/Codec Marker + Live Sample Rate */}
          <div className="flex items-start justify-between gap-2.5">
            <div>
              <div className="w-7 h-[3px] bg-[var(--signal)] mb-1.5" />
              <div className="font-display text-xl font-bold tracking-[0.14em] leading-none text-white flex items-center gap-2">
                <span>{dayStr}</span>
                <span className="text-xs font-mono font-medium tracking-normal text-neutral-400">
                  {track.format}
                </span>
              </div>
            </div>

            <div className="flex items-start gap-2">
              <div className="bg-gradient-to-b from-[#181C26] via-[#0D0F15] to-[#060709] border border-white/20 shadow-[0_12px_28px_rgba(0,0,0,0.7),0_3px_8px_rgba(var(--signal-rgb),0.22),inset_0_1px_1px_rgba(255,255,255,0.28)] rounded-xl px-3 py-1.5 text-right font-mono text-[10px] leading-tight text-neutral-400 tabular-nums">
                <div className="text-white font-medium">
                  {track.bitDepth} / {track.sampleRate}
                </div>
                <div className="text-neutral-400 mt-0.5">
                  {deepOledActive ? (
                    <span className="text-[var(--signal)]/90">
                      {isPlaying ? t.oled.deepOledStatus : t.oled.deepOledStandby}
                      {deepOledReasonBadge ? ` · ${deepOledReasonBadge}` : ''}
                    </span>
                  ) : (
                    <>
                      DAC {Math.round(actualSampleRate / 1000)}kHz · {gainMode}
                      {autoGain
                        ? ` · AGC ${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)}dB`
                        : ''}
                    </>
                  )}
                </div>
              </div>

              {cycleDeepOled && (
                <button
                  type="button"
                  onClick={cycleDeepOled}
                  title={deepOledTitle}
                  aria-label={deepOledTitle}
                  aria-pressed={deepOledActive}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap border ${
                    deepOledActive
                      ? 'bg-[var(--signal)]/20 border-[var(--signal)]/70 text-[var(--signal)]'
                      : deepOledPreference === 'off'
                        ? 'bg-black/40 border-white/10 text-neutral-500 hover:text-neutral-300'
                        : 'bg-white/10 border-white/15 text-neutral-300 hover:bg-white/15'
                  }`}
                >
                  <MoonStar className="w-3 h-3 shrink-0" />
                  <span>OLED</span>
                </button>
              )}

              {!showLyrics && (
                <button
                  type="button"
                  onClick={() => setCarousel3D((prev) => !prev)}
                  aria-pressed={carousel3D}
                  aria-label={carousel3D ? t.oled.carouselDisable : t.oled.carouselEnable}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap border ${
                    carousel3D
                      ? deepOledActive
                        ? 'bg-[var(--signal)]/80 border-[var(--signal)] text-white'
                        : 'bg-[var(--signal)] border-[var(--signal)] text-white shadow-[0_0_12px_rgba(var(--signal-rgb),0.45)]'
                      : 'bg-white/10 border-white/15 text-neutral-200 hover:bg-white/15'
                  }`}
                >
                  <Box className="w-3 h-3 shrink-0" />
                  <span>3D</span>
                </button>
              )}
            </div>
          </div>

          {/* Center Chamber: Toggle smoothly between Album Cover Art and OLED Lyrics Reader */}
          {showLyrics ? (
            <div
              className={`my-2.5 flex-1 flex flex-col min-h-[208px] max-h-[222px] rounded-xl border border-white/12 p-3 ${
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

              {/* Scrollable Lyrics Content */}
              <div className="flex-1 overflow-y-auto hw-scroll pr-1 select-text">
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
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--signal)] hover:bg-[#E04300] text-white text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                      >
                        <Search className="w-3 h-3" />
                        <span>{t.oled.search}</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          ) : carousel3D ? (
            /* Center Hero: Interactive 3D CoverFlow Carousel (Swipe or Tap Side Covers) */
            <div className="oled-stage my-2 flex flex-col justify-between min-h-[196px]">
              <div
                onPointerDown={handleCoverPointerDown}
                onPointerMove={handleCoverPointerMove}
                onPointerUp={finishCoverDrag}
                onPointerCancel={finishCoverDrag}
                aria-label={t.oled.carouselEnable}
                className={`oled-track relative h-[162px] w-full flex items-center justify-center overflow-visible touch-pan-y ${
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
                  const progress = offset + dragOffsetX / 118;
                  const absProgress = Math.abs(progress);
                  const translateX = progress * 94;
                  const translateZ = shouldReduceMotion || deepOledActive ? 0 : -absProgress * 92;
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
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-white text-[9px] font-semibold transition-colors cursor-pointer shadow-sm"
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

                        {/* Subtle bottom scrim + album label on center & adjacent cards */}
                        <div className="oled-cover-label pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/85 to-transparent flex items-end px-2.5 pb-1.5">
                          <AutoScrollText
                            text={item.album}
                            className="w-full"
                            textClassName="font-mono text-[9px] font-semibold tracking-wider text-white/90"
                          />
                        </div>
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
                        className="oled-cover absolute w-[142px] h-[142px] sm:w-[150px] sm:h-[150px] select-none"
                      >
                        {cardBody}
                      </motion.div>
                    );
                  }

                  return (
                    <motion.button
                      key={`${item.id}-${offset}`}
                      type="button"
                      onClick={() => {
                        if (dragStateRef.current.didDrag) return;
                        if (performance.now() < suppressCardClickUntilRef.current) return;
                        setSwipeDirection(offset > 0 ? 1 : -1);
                        onSelectTrack(item.id);
                      }}
                      aria-label={`${t.oled.switchToTrack} ${item.title}`}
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
                      className="oled-cover absolute w-[142px] h-[142px] sm:w-[150px] sm:h-[150px] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] select-none p-0 border-0 bg-transparent text-left"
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
                      className="absolute left-0 z-40 w-7 h-9 rounded-lg bg-black/55 hover:bg-black/80 border border-white/15 text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerStep(1)}
                      aria-label={t.oled.carouselNext}
                      className="absolute right-0 z-40 w-7 h-9 rounded-lg bg-black/55 hover:bg-black/80 border border-white/15 text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              {/* Compact 3D Carousel Track Index & DSP Telemetry Strip */}
              <div className="flex items-center justify-between gap-2 px-1 pt-1.5 border-t border-white/10">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-display text-sm font-bold text-white tabular-nums">
                    {track.indexLabel}
                  </span>
                  <span className="font-mono text-[9px] text-[var(--signal)] whitespace-nowrap">
                    {pureDirect
                      ? t.oled.directBypass
                      : analogWarmth
                        ? t.oled.analogWarmth
                        : t.oled.tenBandDsp}
                  </span>
                </div>

                {carouselQueue.length > 1 && (
                  <div className="flex items-center gap-1" aria-hidden="true">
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
                  {currentQueueIdx + 1}/{carouselQueue.length} · {t.oled.swipeHint}
                </span>
              </div>
            </div>
          ) : (
            /* Center Hero (Classic Mode): Prominent Swipeable Album Cover Art + Geometric Track Stencil */
            <div className="my-3.5 flex items-center gap-4">
              {/* Album / Track Artwork Frame (also swipeable with 3D tilt) */}
              <motion.div
                onPointerDown={handleCoverPointerDown}
                onPointerMove={handleCoverPointerMove}
                onPointerUp={finishCoverDrag}
                onPointerCancel={finishCoverDrag}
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
                className={`oled-cover-hero relative w-[150px] h-[150px] sm:w-[162px] sm:h-[162px] shrink-0 touch-pan-y ${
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
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-white text-[10px] font-semibold transition-colors cursor-pointer shadow-sm"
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

                  {/* Subtle bottom scrim + album label */}
                  <div className="oled-cover-label pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/80 to-transparent flex items-end px-2.5 pb-1.5">
                    <AutoScrollText
                      text={track.album}
                      className="w-full"
                      textClassName="font-mono text-[9px] font-semibold tracking-wider text-white/90"
                    />
                  </div>
                </div>

                {/* Chamfered orange corner index bracket */}
                <div className="pointer-events-none absolute -top-1 -left-1 w-3.5 h-3.5 border-t-2 border-l-2 border-[var(--signal)]" />
                <div className="pointer-events-none absolute -bottom-1 -right-1 w-3.5 h-3.5 border-b-2 border-r-2 border-[var(--signal)]" />
              </motion.div>

              {/* Right Column: Geometric Index Stencil + Editorial Liner Notes */}
              <div className="flex-1 min-w-0 flex flex-col justify-between self-stretch py-0.5">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="inline-block w-5 h-[3px] bg-[var(--signal)] -rotate-12 rounded-full shrink-0" />
                    <span className="font-display text-2xl font-bold tracking-tight leading-none text-white relative">
                      {track.format}
                      <span
                        aria-hidden="true"
                        className="absolute left-0.5 top-1/2 w-[105%] h-[2px] bg-[#090A0C] -rotate-12 -translate-y-1/2"
                      />
                    </span>
                  </div>

                  <div className="flex items-baseline gap-1.5 relative">
                    <span className="font-display text-[48px] font-bold leading-[0.88] tracking-tight text-white tabular-nums">
                      {track.indexLabel}
                    </span>
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--signal)] inline-block shrink-0 mb-1" />
                  </div>
                </div>

                <div className="pt-2 border-t border-white/10">
                  <p className="text-[10px] leading-[1.38] text-neutral-300 font-normal line-clamp-3">
                    {track.notes}
                  </p>
                  <div className="mt-1.5 font-mono text-[9px] text-[var(--signal)] tabular-nums">
                    {pureDirect
                      ? t.oled.directBypass
                      : analogWarmth
                        ? t.oled.analogWarmth
                        : t.oled.tenBandDsp}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Live Web Audio Spectrum Analyzer */}
          <div className="oled-wave w-full h-10 mb-2.5 px-1">
            <canvas ref={canvasRef} className="w-full h-full block" />
          </div>

          {/* Safety Orange Central Timecode Capsule + Interactive Scrubber */}
          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center justify-center gap-3 w-full">
              <span className="font-mono text-[10px] text-neutral-400 tabular-nums w-10 text-right">
                {formatTime(currentTime)}
              </span>

              <div
                className={`px-5 py-1 rounded-lg font-display text-base sm:text-lg font-bold tracking-[0.12em] leading-none tabular-nums ${
                  deepOledActive
                    ? 'bg-[#CC3D00] text-white shadow-none'
                    : 'bg-gradient-to-b from-[var(--signal-hi)] to-[var(--signal-lo)] text-white shadow-[0_6px_22px_rgba(var(--signal-rgb),0.48),inset_0_1px_0_rgba(255,255,255,0.35)]'
                }`}
              >
                {formatTime(currentTime)} / {formatTime(duration)}
              </div>

              <span className="font-mono text-[10px] text-neutral-400 tabular-nums w-10">
                -{formatTime(Math.max(0, duration - currentTime))}
              </span>
            </div>

            {/* Interactive precision scrub track */}
            <div className="w-full px-1 relative flex items-center h-5 rounded-full focus-within:ring-2 focus-within:ring-[var(--signal)]">
              <div className="w-full h-[3px] bg-white/15 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[var(--signal)] transition-[width] duration-100"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                type="range"
                aria-label={t.oled.seekAria}
                min={0}
                max={Math.max(1, duration)}
                step={0.1}
                value={currentTime}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="hifi-slider absolute inset-0 w-full opacity-0 cursor-pointer"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

