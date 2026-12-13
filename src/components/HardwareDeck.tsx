import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  FileText,
  Heart,
  ListMusic,
  ListOrdered,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { ActiveTab, GainMode, RepeatMode, Track } from '../types/audio';
import { useDeepOled } from '../context/DeepOledContext';
import { useI18n } from '../context/LanguageContext';
import { describePlaybackRate } from '../utils/rateStatus';
import { AutoScrollText } from './AutoScrollText';
import { WaveStrip } from './WaveStrip';
import { formatTime } from '../utils/formatTime';
import type { SleepTimerChoice } from '../utils/sleepTimer';
import { SleepTimerBadge } from './SleepTimerBadge';
import { WaveStyle } from '../utils/waveStyle';
import {
  TRANSPORT_SCALE_VALUE,
  type TransportFrame,
  type TransportScale,
} from '../utils/transportAppearance';
import type { BudsState } from '../hooks/useBuds';
import { DeckPlate, TWO_CORNER_CLIP } from './DeckPlate';
import { formatBudsCharge, formatBudsDetail, type BudsChargeTone } from '../utils/budsCharge';

/** How long the Lyrics key stays down before the lyrics app opens. */
const LYRICS_APP_PRESS_MS = 520;

/** Transport keys are glyph-only: no plate, no border and no shadow. The icon
 *  keeps z-10 so the haptic press tint (.haptic-btn::after) paints under it. */
// The keys keep the deck's bare look: no plate, no border. The only thing
// telling them apart from the deck is a drop-shadow, which the .transport-key
// rule paints around the glyph itself.
const TRANSPORT_KEY =
  'haptic-btn transport-key bg-transparent text-[var(--signal-text)] flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)]';

interface HardwareDeckProps {
  track: Track;
  /** Rate the audio graph runs at, in Hz. */
  engineSampleRate: number;
  /** Rate the browser was asked for; differs when it refused. */
  requestedSampleRate: number | null;
  isPlaying: boolean;
  /** Frequency bins for the analyzer painted behind the dock. */
  getSpectrumData: () => Uint8Array;
  /** Time-domain samples, used by the trace styles. */
  getWaveformData: () => Uint8Array;
  /** Shape of the dock analyzer, chosen in Settings. */
  waveStyle: WaveStyle;
  /** Size of the transport keys, chosen in Appearance. */
  transportScale?: TransportScale;
  /** Plate behind the transport keys, chosen in Appearance. */
  transportFrame?: TransportFrame;
  /** Display normalization from the track's stored loudness. */
  spectrumGain: number;
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  volume: number; // 0..1
  gainMode: GainMode;
  pureDirect: boolean;
  analogWarmth: boolean;
  autoGain: boolean;
  autoGainTrimDb: number;
  shuffle: boolean;
  repeat: RepeatMode;
  activeTab: ActiveTab;
  isDark: boolean;
  showLyrics: boolean;
  /** Whether the track on screen is in the favourites list. */
  isFavorite: boolean;
  hapticEnabled?: boolean;
  updateAvailable?: boolean;
  /** Earbud state: its glyph and charge ride beside the DSP key. */
  buds?: BudsState;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onVolumeChange: (v: number) => void;
  onCycleGainMode: () => void;
  onToggleBiometricMode: () => void;
  onToggleAutoGain: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSelectTab: (tab: ActiveTab) => void;
  onToggleDark: () => void;
  onToggleLyrics: () => void;
  /** Held-down Lyrics: leaves for the configured third-party lyrics app. */
  onOpenLyricsApp?: () => void;
  onToggleFavorite: () => void;
  onOpenSettings: () => void;
  /** Opens the editable queue: what plays next, in order. */
  onOpenQueue: () => void;
  /** Armed sleep timer: the deck says what will stop the music, and when. */
  sleepTimer: SleepTimerChoice;
  /** Moment the mode was armed; the badge counts down from it. */
  sleepTimerStartedAt: number | null;
}

export const HardwareDeck: React.FC<HardwareDeckProps> = ({
  track,
  engineSampleRate,
  requestedSampleRate,
  isPlaying,
  getSpectrumData,
  getWaveformData,
  waveStyle,
  transportScale = 'normal',
  transportFrame = 'none',
  spectrumGain,
  currentTime,
  duration,
  onSeek,
  volume,
  gainMode,
  pureDirect,
  analogWarmth,
  autoGain,
  autoGainTrimDb,
  shuffle,
  repeat,
  activeTab,
  isDark,
  showLyrics,
  isFavorite,
  hapticEnabled = true,
  updateAvailable = false,
  buds,
  onTogglePlay,
  onPrev,
  onNext,
  onVolumeChange,
  onCycleGainMode,
  onToggleBiometricMode,
  onToggleAutoGain,
  onToggleShuffle,
  onCycleRepeat,
  onSelectTab,
  onToggleDark,
  onToggleLyrics,
  onOpenLyricsApp,
  onToggleFavorite,
  onOpenSettings,
  onOpenQueue,
  sleepTimer,
  sleepTimerStartedAt,
}) => {
  const { t } = useI18n();
  /** What the plate can prove about the rate: the file's own or resampled. */
  const rateReadout = describePlaybackRate(track, engineSampleRate, requestedSampleRate);
  // The plate takes the short form of the same reading the panel shows:
  // "RESAMP 44kHz→48kHz" runs off a 320px seam row, the tooltip keeps the rest.

  // The plate is one class on each key: the bare deck stays the default, so an
  // empty string here leaves the transport exactly as it was.
  const frameClass =
    transportFrame === 'square'
      ? 'transport-frame transport-frame-square'
      : transportFrame === 'round'
        ? 'transport-frame transport-frame-round'
        : '';
  // Earbuds beside the DSP key: the glyph is there whenever the shell can open
  // the socket, and the charge only while a pair reports it. Both buds print,
  // because a single number never says which one is the low one; the case only
  // stands in when neither earbud reports.
  const budsConnected = buds?.supported === true && buds.status === 'connected';
  const budsBattery = buds?.battery ?? null;
  const budsLabels = {
    left: t.settings.budsLeft,
    right: t.settings.budsRight,
    case: t.settings.budsCase,
  };
  const budsCharge = budsConnected ? formatBudsCharge(budsBattery, budsLabels) : null;
  const budsTitle = formatBudsDetail(budsBattery, budsLabels, t.settings.budsLabel);
  /**
   * Only the number takes a tone, from the shared cut-offs: green at a full
   * bud, yellow, amber, and red when it is nearly empty. The L/R letters and
   * the dot keep the plain ink of the rest of the row.
   */
  const chargeToneClass = (tone: BudsChargeTone) =>
    tone === 'low'
      ? 'text-[#b3261e] dark:text-[#ff7a6b]'
      : tone === 'mid'
        ? 'text-[#a04a00] dark:text-[#ffb457]'
        : tone === 'high'
          ? 'text-[#7a6200] dark:text-[#fde047]'
          : 'text-[#147a37] dark:text-[#4ade80]';
  const chargeInkClass = 'text-[#111317] dark:text-white';
  /**
   * Bracket, numbers and glyph carry the same shadow as the plates. The dark
   * scheme needs its own: a quarter-black line over a near-black plate read as
   * nothing, so there it is almost solid black.
   */
  const chargeShadowClass =
    'drop-shadow-[0_1px_0_rgba(15,17,21,0.25)] dark:drop-shadow-[0_1px_0_rgba(0,0,0,1),0_2px_2px_rgba(0,0,0,0.9)]';
  const chargeBracketClass = `shrink-0 h-3.5 w-[5px] border-[#111317] dark:border-white ${chargeShadowClass}`;
  // The analyzer keeps the frame budget it had in the OLED: deep OLED exists to
  // save power, so its 165 ms cap follows the bars into the dock.
  const { active: deepOledActive } = useDeepOled();
  const wheelElRef = useRef<HTMLDivElement | null>(null);
  const volumeRef = useRef<number>(volume);
  volumeRef.current = volume;
  const hapticEnabledRef = useRef<boolean>(hapticEnabled);
  hapticEnabledRef.current = hapticEnabled;
  const onVolumeChangeRef = useRef(onVolumeChange);
  onVolumeChangeRef.current = onVolumeChange;
  const dragStartY = useRef<number | null>(null);
  const dragStartVol = useRef<number>(volume);
  const lastDetentStepRef = useRef<number>(Math.round(volume * 20));
  const prevVolumeRef = useRef<number>(volume);
  const lastFlickerAtRef = useRef<number>(0);
  const flickerTimerRef = useRef<number | null>(null);
  const wheelHapticTimerRef = useRef<number | null>(null);
  const btnHapticTimerRef = useRef<number | null>(null);

  // The phone dock is out of flow, so the deck reserves its height in flow. That
  // was a fixed 69px: 9px short at the default font size and 32px short with a
  // 22px system font, where the seek row ends up under the bar. Measure it.
  const dockRef = useRef<HTMLDivElement | null>(null);
  const [dockHeight, setDockHeight] = useState(69);
  useLayoutEffect(() => {
    const el = dockRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      if (next <= 0) return;
      setDockHeight(next);
      // The queue sheet stops above the same bar: it reads the same number.
      document.documentElement.style.setProperty('--app-dock-h', `${next}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const bioPulseTimerRef = useRef<number | null>(null);
  const [bioPulse, setBioPulse] = useState(false);
  const [flickerPhase, setFlickerPhase] = useState<'a' | 'b'>('a');
  const [isFlickering, setIsFlickering] = useState(false);
  const [wheelHaptic, setWheelHaptic] = useState(false);
  const [activeHapticBtn, setActiveHapticBtn] = useState<string | null>(null);
  const [pressedDock, setPressedDock] = useState<string | null>(null);

  /**
   * The Lyrics key doubles as the way out to the configured lyrics app: a held
   * press opens it, a tap still toggles the panel. The click that arrives with
   * the release belongs to the long press, not to a tap.
   */
  const lyricsAppPressTimerRef = useRef<number | null>(null);
  const lyricsAppPressAtRef = useRef(0);
  const lyricsAppPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  const cancelLyricsAppPress = () => {
    if (lyricsAppPressTimerRef.current !== null) {
      window.clearTimeout(lyricsAppPressTimerRef.current);
      lyricsAppPressTimerRef.current = null;
    }
    lyricsAppPressOriginRef.current = null;
  };

  const startLyricsAppPress = (e: React.PointerEvent) => {
    if (!onOpenLyricsApp) return;
    cancelLyricsAppPress();
    lyricsAppPressOriginRef.current = { x: e.clientX, y: e.clientY };
    lyricsAppPressTimerRef.current = window.setTimeout(() => {
      lyricsAppPressTimerRef.current = null;
      lyricsAppPressAtRef.current = performance.now();
      onOpenLyricsApp();
    }, LYRICS_APP_PRESS_MS);
  };

  const moveLyricsAppPress = (e: React.PointerEvent) => {
    const origin = lyricsAppPressOriginRef.current;
    if (!origin) return;
    if (Math.abs(e.clientX - origin.x) > 10 || Math.abs(e.clientY - origin.y) > 10) {
      cancelLyricsAppPress();
    }
  };

  const handleLyricsClick = () => {
    if (performance.now() - lyricsAppPressAtRef.current < 900) return;
    onToggleLyrics();
  };

  useEffect(() => {
    if (!hapticEnabled) {
      setWheelHaptic(false);
      setActiveHapticBtn(null);
    }
  }, [hapticEnabled]);

  const triggerWheelHaptic = () => {
    if (!hapticEnabledRef.current) return;
    setWheelHaptic(true);
    if (wheelHapticTimerRef.current !== null) {
      window.clearTimeout(wheelHapticTimerRef.current);
    }
    wheelHapticTimerRef.current = window.setTimeout(() => {
      setWheelHaptic(false);
      wheelHapticTimerRef.current = null;
    }, 130);
  };

  const triggerButtonHaptic = (id: string, action: () => void) => {
    if (hapticEnabledRef.current) {
      setActiveHapticBtn(id);
      if (btnHapticTimerRef.current !== null) {
        window.clearTimeout(btnHapticTimerRef.current);
      }
      btnHapticTimerRef.current = window.setTimeout(() => {
        setActiveHapticBtn(null);
        btnHapticTimerRef.current = null;
      }, 135);
    }
    action();
  };

  useEffect(() => {
    if (Math.abs(prevVolumeRef.current - volume) > 0.001) {
      prevVolumeRef.current = volume;
      const now = performance.now();
      setIsFlickering(true);
      if (now - lastFlickerAtRef.current >= 140) {
        lastFlickerAtRef.current = now;
        setFlickerPhase((phase) => (phase === 'a' ? 'b' : 'a'));
      }
      if (flickerTimerRef.current !== null) {
        window.clearTimeout(flickerTimerRef.current);
      }
      flickerTimerRef.current = window.setTimeout(() => {
        setIsFlickering(false);
        flickerTimerRef.current = null;
      }, 190);
    }
  }, [volume]);

  useEffect(() => {
    const el = wheelElRef.current;
    if (!el) return;
    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.04 : -0.04;
      triggerWheelHaptic();
      onVolumeChangeRef.current(Math.max(0, Math.min(1, volumeRef.current + step)));
    };
    el.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleNativeWheel);
  }, []);

  useEffect(() => {
    return () => {
      if (flickerTimerRef.current !== null) {
        window.clearTimeout(flickerTimerRef.current);
      }
      if (wheelHapticTimerRef.current !== null) {
        window.clearTimeout(wheelHapticTimerRef.current);
      }
      if (btnHapticTimerRef.current !== null) {
        window.clearTimeout(btnHapticTimerRef.current);
      }
      if (bioPulseTimerRef.current !== null) {
        window.clearTimeout(bioPulseTimerRef.current);
      }
      if (lyricsAppPressTimerRef.current !== null) {
        window.clearTimeout(lyricsAppPressTimerRef.current);
      }
    };
  }, []);

  const volPercent = Math.round(volume * 100);
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const railInk = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(17, 19, 23, 0.18)';
  const dbReadout = volume <= 0.01 ? '-∞ dB' : `${(20 * Math.log10(volume)).toFixed(1)} dB`;
  const flickerClass = isFlickering
    ? flickerPhase === 'a'
      ? 'animate-dial-flicker-a'
      : 'animate-dial-flicker-b'
    : undefined;

  // Giant 204px wheel tucked further left (-128px) so a narrower ~76px machined arc protrudes cleanly
  // Visible right-semicircle arc from bottom-right (+66 deg) counter-clockwise up to top-right (-66 deg)
  // r = 84 -> arc length = (132/180) * pi * 84 = 193.52
  const arcLength = 193.52;
  const activeArcOffset = arcLength * (1 - volume);
  const wheelRotationDeg = -volume * 132;

  // Generate 44 machined knurl ticks around the 204px outer wheel perimeter
  const knurlTicks = Array.from({ length: 44 }, (_, idx) => {
    const angle = (idx / 44) * Math.PI * 2;
    const x1 = 102 + Math.cos(angle) * 94;
    const y1 = 102 + Math.sin(angle) * 94;
    const x2 = 102 + Math.cos(angle) * 100;
    const y2 = 102 + Math.sin(angle) * 100;
    return { x1, y1, x2, y2, idx };
  });

  // Indicator dot position along the visible right slice (from +62 deg bottom to -62 deg top)
  const indicatorAngleRad = ((62 - volume * 124) * Math.PI) / 180;
  const indicatorX = 102 + Math.cos(indicatorAngleRad) * 68;
  const indicatorY = 102 + Math.sin(indicatorAngleRad) * 68;

  // The landscape dial is the wheel seen edge on: a 44x96 roller whose skirt
  // carries the same knurl and signal arc. The bands roll with the value the
  // way the 204px wheel's teeth turn, so both sizes read as one instrument.
  const miniTeeth = Array.from({ length: 30 }, (_, idx) => ({ idx, y: idx * 4.5 }));
  const miniRollPx = -volume * 36;
  const miniLedY = 76 - volume * 70;

  const handleDialPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartY.current = e.clientY;
    dragStartVol.current = volume;
    lastDetentStepRef.current = Math.round(volume * 20);
    triggerWheelHaptic();
  };

  const handleDialPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    const deltaY = dragStartY.current - e.clientY;
    const next = Math.max(0, Math.min(1, dragStartVol.current + deltaY / 160));
    const step = Math.round(next * 20);
    if (step !== lastDetentStepRef.current) {
      lastDetentStepRef.current = step;
      triggerWheelHaptic();
    }
    onVolumeChange(next);
  };

  const handleDialPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current !== null && Math.abs(dragStartY.current - e.clientY) < 4) {
      const next = volume >= 0.95 ? 0.15 : Math.min(1, volume + 0.15);
      triggerWheelHaptic();
      onVolumeChange(next);
    }
    dragStartY.current = null;
  };

  /** Arrow/Home/End volume keys: the wheel and the landscape fader share them. */
  const handleDialKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      triggerWheelHaptic();
      onVolumeChange(Math.min(1, volume + 0.05));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      triggerWheelHaptic();
      onVolumeChange(Math.max(0, volume - 0.05));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      triggerWheelHaptic();
      onVolumeChange(e.key === 'Home' ? 0 : 1);
    }
  };

  const handleBioTap = () => {
    setBioPulse(true);
    onToggleBiometricMode();
    if (bioPulseTimerRef.current !== null) {
      window.clearTimeout(bioPulseTimerRef.current);
    }
    bioPulseTimerRef.current = window.setTimeout(() => {
      setBioPulse(false);
      bioPulseTimerRef.current = null;
    }, 300);
  };

  // The dock sinks on press. Pointer state instead of :active, which browsers do
  // not fire for touch; dragging off the item releases it, like a native button.
  const dockPress = (id: string) => ({
    onPointerDown: () => setPressedDock(id),
    onPointerUp: () => setPressedDock(null),
    onPointerCancel: () => setPressedDock(null),
    onPointerLeave: () =>
      setPressedDock((current) => (current === id ? null : current)),
  });

  const dockItems: {
    id: ActiveTab | 'settings' | 'queue';
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    active: boolean;
    badge?: boolean;
  }[] = [
    {
      id: 'library',
      label: t.app.tracksShort,
      icon: <ListMusic className="w-7 h-7" />,
      onClick: () => onSelectTab('library'),
      active: activeTab === 'library',
    },
    {
      id: 'eq',
      label: t.app.eqShort,
      icon: <SlidersHorizontal className="w-7 h-7" />,
      onClick: () => onSelectTab('eq'),
      active: activeTab === 'eq',
    },
    {
      id: 'spectrum',
      label: t.app.dacShort,
      icon: <Activity className="w-7 h-7" />,
      onClick: () => onSelectTab('spectrum'),
      active: activeTab === 'spectrum',
    },
    {
      id: 'queue',
      label: t.app.queueShort,
      icon: <ListOrdered className="w-7 h-7" />,
      onClick: onOpenQueue,
      active: false,
    },
    {
      id: 'settings',
      label: t.settings.shortLabel,
      icon: <Cpu className="w-7 h-7 text-[var(--signal)]" />,
      onClick: onOpenSettings,
      active: false,
      badge: updateAvailable,
    },
  ];

  return (
    <div
      dir="ltr"
      className="deck-shell relative bg-[#F2F3F5] dark:bg-[#191B22] text-[#111317] dark:text-[#F3F4F6] pt-2 pb-3 select-none transition-colors duration-200"
      style={{ overflowX: 'clip' }}
    >
      {/* Stepped Mechanical Seam Bridge (DAC-32 Plate + Auto-Gain AGC Latch + Sculpted Mecha Gain Latch) */}
      <div className="flex items-center justify-between gap-0.5 px-3.5 mb-1.5 -mt-3 relative z-20">
        <div className="relative shrink-0 text-white px-2.5 py-1 flex items-center gap-1.5 whitespace-nowrap">
          <DeckPlate
            clipPath="polygon(0 0, calc(100% - 10px) 0, 100% 100%, 8px 100%)"
            face="bg-gradient-to-b from-[#2A2E36] to-[#1A1C22] dark:from-[#181A20] dark:to-[#0A0B0E] border-b border-white/10"
            shadow="latch"
          />
          {/* The rate the graph really runs at, and whether the file was
              resampled to get there. It changes with every track. */}
          <span
            title={rateReadout.title}
            className="relative font-mono text-[9px] font-semibold tracking-wider text-neutral-200 tabular-nums whitespace-nowrap"
          >
            {rateReadout.shortTag}
          </span>
        </div>

        {/* The latch is a 25px plate, so the hit area is a transparent 44px
            button around it: the plate keeps its notched clip, which would have
            clipped any pseudo-element grown past its own box. The negative
            margins cancel the added height, so the seam row keeps its size. */}
        <button
          type="button"
          onClick={() => triggerButtonHaptic('autogain', onToggleAutoGain)}
          aria-pressed={autoGain}
          aria-label={`${t.deck.autoGainAria}: ${autoGain ? t.deck.active : t.deck.inactive}`}
          className="h-11 -my-[9.5px] shrink-0 flex items-center bg-transparent cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)]"
        >
          <span
            className={`relative px-2 py-1 flex items-center gap-1 text-[9.5px] font-mono font-semibold tracking-wider transition-all active:scale-95 whitespace-nowrap ${
              autoGain ? 'text-white' : 'text-neutral-400'
            }`}
          >
            <DeckPlate
              clipPath="polygon(6px 0, calc(100% - 6px) 0, 100% 100%, 0 100%)"
              face={`border-b ${
                autoGain
                  ? 'bg-gradient-to-b from-[#2A2E36] to-[#171920] border-[var(--signal)]/70'
                  : 'bg-gradient-to-b from-[#22252C] to-[#14161B] border-white/10'
              }`}
              shadow="latch"
            />
            <span
              className={`relative w-1.5 h-1.5 rounded-full transition-colors ${
                autoGain ? 'bg-[var(--signal)]' : 'bg-neutral-500'
              }`}
            />
            <span className="relative">AGC</span>
            <span
              data-crt-tint
              className={`relative ${
                autoGain ? 'text-[var(--signal-on-plate)] tabular-nums' : 'text-neutral-400'
              }`}
            >
              {autoGain
                ? `${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)}dB`
                : t.deck.off}
            </span>
          </span>
        </button>

        {/* Compact gain latch: the plate is a child of a 44px button, so the
            tap target stays big while the seam row only carries the plate. */}
        <button
          type="button"
          onClick={onCycleGainMode}
          aria-label={`${t.deck.gainStageAria}: ${gainMode}`}
          className="group h-11 -my-[9.5px] shrink-0 flex items-center bg-transparent cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)]"
        >
          <span className="relative flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 text-white transition-all duration-150 active:scale-[0.97]">
            <DeckPlate
              clipPath="polygon(10px 0, 100% 0, 100% 100%, 14px 100%, 0 65%)"
              face="bg-gradient-to-b from-[#252830] to-[#15171C] dark:from-[#1B1E25] dark:to-[#0B0C10] hover:from-[#2D313B] hover:to-[#1B1E24]"
              shadow="latch"
            />
            <span className="relative flex items-center gap-[3px]">
              <span
                className={`relative w-1.5 h-1.5 rounded-full transition-colors ${
                  gainMode === 'LOW' ? 'bg-[var(--signal)]' : 'bg-neutral-500'
                }`}
              />
              <span
                className={`relative w-1.5 h-1.5 rounded-full transition-colors ${
                  gainMode === 'HIGH' ? 'bg-[var(--signal)]' : 'bg-neutral-500'
                }`}
              />
              <span
                className={`relative w-1.5 h-1.5 rounded-full transition-colors ${
                  gainMode === 'TURBO' ? 'bg-[var(--signal)]' : 'bg-neutral-500'
                }`}
              />
            </span>
            <span className="relative font-mono text-[8.5px] uppercase tracking-wider text-neutral-400 leading-none">
              {t.deck.gain}
            </span>
            <span className="relative font-display text-[11px] font-bold tracking-wide text-white leading-none">
              {gainMode}
            </span>
          </span>
        </button>
      </div>

      {/* Middle Architectural Split: Narrower Edge-Mounted Half-Wheel + Synchronized Right Info/DSP.
          The row's floor is the wheel: 168 of skirt, and every pixel it gives
          goes to the glass above, which had ended at the photo's own bottom. */}
      <div className="knob-row relative flex items-center min-h-[170px] mb-2 pr-4">
        {/* The wheel seen side on: the same gunmetal bezel, knurled skirt,
            right-hand signal arc and LED, at 88/204 scale so the dial fits the
            deck's 102px row. Hidden in portrait, where the wheel itself shows. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label={t.deck.volumeWheel}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={volPercent}
          aria-valuetext={`${volPercent}% (${dbReadout})`}
          title={t.deck.volumeHint}
          onPointerDown={handleDialPointerDown}
          onPointerMove={handleDialPointerMove}
          onPointerUp={handleDialPointerUp}
          onKeyDown={handleDialKeyDown}
          className="deck-dial-mini"
        >
          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 44 96">
            <defs>
              <linearGradient id="miniRollerBody" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#07080B" />
                <stop offset="16%" stopColor="#1A1E26" />
                <stop offset="40%" stopColor="#3C424F" />
                <stop offset="58%" stopColor="#20242C" />
                <stop offset="100%" stopColor="#07080B" />
              </linearGradient>
              {/* The ends darken: a cylinder turning away from the light. */}
              <linearGradient id="miniRollerEnds" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#000000" stopOpacity="0.9" />
                <stop offset="14%" stopColor="#000000" stopOpacity="0" />
                <stop offset="86%" stopColor="#000000" stopOpacity="0" />
                <stop offset="100%" stopColor="#000000" stopOpacity="0.92" />
              </linearGradient>
              <clipPath id="miniRollerClip">
                <rect x="6" y="4" width="25" height="74" rx="4" />
              </clipPath>
            </defs>

            {/* The plate the roller sits in: recessed, matte gunmetal. */}
            <rect
              x="1"
              y="1"
              width="42"
              height="94"
              rx="9"
              fill="#0A0B0E"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1"
            />

            <g clipPath="url(#miniRollerClip)">
              <rect x="6" y="4" width="25" height="74" fill="url(#miniRollerBody)" />

              {/* Knurled bands: the 204px skirt's teeth, edge on. */}
              <g transform={`translate(0 ${miniRollPx})`}>
                {miniTeeth.map((tooth) => (
                  <line
                    key={tooth.idx}
                    x1="6"
                    x2="31"
                    y1={tooth.y}
                    y2={tooth.y}
                    stroke={
                      tooth.idx % 4 === 0
                        ? 'rgba(var(--signal-rgb), 0.55)'
                        : 'rgba(255,255,255,0.14)'
                    }
                    strokeWidth={tooth.idx % 4 === 0 ? '1.1' : '0.9'}
                  />
                ))}
              </g>

              <rect x="6" y="4" width="25" height="74" fill="url(#miniRollerEnds)" />
            </g>

            {/* Signal arc on the roller's rim, filling upward like the wheel's. */}
            <line
              x1="33"
              y1="76"
              x2="33"
              y2="6"
              stroke="#0B0C10"
              strokeWidth="3.4"
              strokeLinecap="round"
            />
            <line
              x1="33"
              y1="76"
              x2="33"
              y2="6"
              style={{ stroke: isFlickering ? 'var(--signal-flash)' : 'var(--signal)' }}
              strokeWidth={isFlickering ? '3' : '2.6'}
              strokeLinecap="round"
              strokeDasharray={70}
              strokeDashoffset={70 * (1 - volume)}
              className={flickerClass}
            />

            {isFlickering && (
              <circle
                cx="33"
                cy={miniLedY}
                r="4.4"
                style={{ fill: 'rgba(var(--signal-rgb), 0.28)' }}
                className={flickerClass}
              />
            )}

            <circle
              cx="33"
              cy={miniLedY}
              r={isFlickering ? '2.6' : '2.2'}
              style={{ fill: isFlickering ? 'var(--signal-flash)' : 'var(--signal)' }}
              className={flickerClass}
            />
          </svg>

          {/* The digital window under the roller, as in the 204px wheel's core. */}
          <div className="deck-dial-mini-readout">
            <span
              className={`font-mono font-semibold tabular-nums leading-none ${
                isFlickering ? `text-[#FFD7C2] ${flickerClass}` : 'text-white'
              }`}
            >
              {volPercent}
            </span>
            {volPercent < 100 && (
              <span className="font-mono text-[6px] text-[var(--signal-text)] tabular-nums leading-none whitespace-nowrap">
                {dbReadout.replace(' dB', '')}
              </span>
            )}
          </div>
        </div>

        {/* LEFT EDGE: Narrower exposed slice (80px col, wheel tucked -128px) with deep 3D recessed shadow */}
        <div className="deck-dial relative w-[82px] h-[168px] shrink-0">
          {/* Deep recessed pocket shadow cast onto the deck surface */}
          {/* The pocket's size, not a round one: a 220 shadow hanging from -8
              ended 7px below the knob row and stretched the frame past the
              viewport once its clip was gone. It tracks the wheel's radius. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-[99px] -top-[7px] w-[182px] h-[182px] rounded-full bg-gradient-to-r from-black/35 via-black/20 to-transparent dark:from-black/75 dark:via-black/45 blur-[6px]"
          />

          <div
            ref={wheelElRef}
            role="slider"
            tabIndex={0}
            aria-label={t.deck.volumeWheel}
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={volPercent}
            aria-valuetext={`${volPercent}% (${dbReadout})`}
            onPointerDown={handleDialPointerDown}
            onPointerMove={handleDialPointerMove}
            onPointerUp={handleDialPointerUp}
            // ARIA slider semantics: Home = minimum, End = maximum.
            onKeyDown={handleDialKeyDown}
            title={t.deck.volumeHint}
            className={`haptic-wheel absolute -left-[92px] top-0 w-[168px] h-[168px] rounded-full cursor-ns-resize touch-none focus-visible:outline-2 focus-visible:outline-[var(--signal)] shadow-[16px_12px_34px_rgba(0,0,0,0.46),6px_4px_12px_rgba(0,0,0,0.32)] ${
              wheelHaptic ? 'is-haptic-active' : ''
            }`}
          >
            {/* Outer Knurled Bezel + Semicircle Gauge SVG with 3D Radial Lighting */}
            <svg className="w-full h-full overflow-visible" viewBox="0 0 204 204">
              <defs>
                <radialGradient id="wheelBezelGrad" cx="38%" cy="32%" r="70%">
                  <stop offset="0%" stopColor="#2A2E38" />
                  <stop offset="65%" stopColor="#14161C" />
                  <stop offset="100%" stopColor="#090A0D" />
                </radialGradient>
                <radialGradient id="wheelCapGrad" cx="35%" cy="30%" r="72%">
                  <stop offset="0%" stopColor="#2B303B" />
                  <stop offset="55%" stopColor="#181B22" />
                  <stop offset="100%" stopColor="#0D0E12" />
                </radialGradient>
                <radialGradient id="wheelCoreGrad" cx="40%" cy="35%" r="70%">
                  <stop offset="0%" stopColor="#1C1F27" />
                  <stop offset="100%" stopColor="#0A0B0E" />
                </radialGradient>
              </defs>

              {/* Recessed matte gunmetal base */}
              <circle
                cx="102"
                cy="102"
                r="102"
                fill="url(#wheelBezelGrad)"
                stroke="rgba(255,255,255,0.16)"
                strokeWidth="1.5"
              />

              {/* Rotating machined knurl perimeter teeth */}
              <g style={{ transformOrigin: '102px 102px', transform: `rotate(${wheelRotationDeg}deg)` }}>
                {knurlTicks.map((tick) => (
                  <line
                    key={tick.idx}
                    x1={tick.x1}
                    y1={tick.y1}
                    x2={tick.x2}
                    y2={tick.y2}
                    style={{
                      stroke:
                        tick.idx % 4 === 0 ? 'rgba(var(--signal-rgb), 0.75)' : 'rgba(255,255,255,0.3)',
                    }}
                    strokeWidth={tick.idx % 4 === 0 ? '2' : '1.4'}
                    strokeLinecap="round"
                  />
                ))}
              </g>

              {/* Background right-semicircle gauge groove (+66 deg bottom to -66 deg top) */}
              <path
                d="M 136.17 178.74 A 84 84 0 0 0 136.17 25.26"
                fill="none"
                stroke="#0B0C10"
                strokeWidth="7"
                strokeLinecap="round"
              />

              {/* Active Safety Orange volume sweep filling upward */}
              <path
                d="M 136.17 178.74 A 84 84 0 0 0 136.17 25.26"
                fill="none"
                style={{ stroke: isFlickering ? 'var(--signal-flash)' : 'var(--signal)' }}
                strokeWidth={isFlickering ? '6' : '5.5'}
                strokeLinecap="round"
                strokeDasharray={arcLength}
                strokeDashoffset={activeArcOffset}
                className={flickerClass}
              />

              {/* Inner brushed dark aluminum wheel face */}
              <circle
                cx="102"
                cy="102"
                r="74"
                fill="url(#wheelCapGrad)"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1.2"
              />

              {/* Deep machined inner well */}
              <circle
                cx="102"
                cy="102"
                r="58"
                fill="url(#wheelCoreGrad)"
                stroke="rgba(0,0,0,0.75)"
                strokeWidth="2"
              />

              {/* Subtle electrical halo around LED marker during adjustment */}
              {isFlickering && (
                <circle
                  cx={indicatorX}
                  cy={indicatorY}
                  r="6.8"
                  style={{ fill: 'rgba(var(--signal-rgb), 0.28)' }}
                  className={flickerClass}
                />
              )}

              {/* Active rotating orange LED index marker */}
              <circle
                cx={indicatorX}
                cy={indicatorY}
                r={isFlickering ? '3.9' : '3.4'}
                style={{ fill: isFlickering ? 'var(--signal-flash)' : 'var(--signal)' }}
                className={flickerClass}
              />
            </svg>

            {/* Digital Readout tucked flush against the left screen edge inside the dark wheel core */}
            <div
              data-crt-tint
              className="pointer-events-none absolute inset-y-0 left-[96px] flex flex-col items-start justify-center text-left drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]"
            >
              <span className="font-mono text-[8px] uppercase tracking-widest text-neutral-400">
                {t.deck.vol}
              </span>
              <span
                className={`font-orbitron font-bold leading-none tabular-nums mt-0.5 transition-colors duration-100 ${
                  // Three Orbitron digits at 25px run past the dark core and into the
                  // gauge arc; at max volume they drop to 20px and stay inside the disc.
                  volPercent >= 100 ? 'text-[20px]' : 'text-[25px]'
                } ${isFlickering ? `text-[#FFD7C2] ${flickerClass}` : 'text-white'}`}
              >
                {volPercent}
              </span>
              <span className="font-mono text-[8px] text-[var(--signal-text)] mt-0.5 tabular-nums whitespace-nowrap">
                {dbReadout}
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT ZONE: Cleanly Ordered Track Identity + Tactile DSP & Theme Controls */}
        {/* px-2, not pl-2: the key row ends on the last key, and with the
            padding only on the left the moon sat flush against the shell. */}
        <div className="deck-info flex-1 min-w-0 px-2 flex flex-col justify-between gap-3">
          <div>
            <h1 className="font-display text-[26px] font-bold uppercase tracking-tight leading-[1.02] text-[#111317] dark:text-[#F3F4F6] drop-shadow-[0_1px_1px_rgba(0,0,0,0.06)]">
                <AutoScrollText text={track.title} className="w-full" />
              </h1>
              <p className="font-display text-[17px] font-semibold uppercase tracking-wide text-[var(--signal-text)] leading-tight mt-0.5">
                <AutoScrollText text={track.artist} className="w-full" />
              </p>
              <div className="mt-2.5 h-[1.5px] w-full bg-[#D0D4DC] dark:bg-white/12 shadow-[0_1px_0_rgba(255,255,255,0.6)] dark:shadow-none" />
              <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-neutral-600 dark:text-neutral-400 min-w-0">
                {/* Album and genre name the track; neither scrolls. At 338px the
                    scroll mask cut them at both ends, so the album takes the
                    free width and ends in an ellipsis. */}
                <AutoScrollText text={track.album} truncate className="min-w-0 flex-1" />
                {track.genre && (
                  <>
                    <span aria-hidden="true" className="shrink-0">
                      ·
                    </span>
                    <span className="shrink-0 max-w-[42%] truncate" title={track.genre}>
                      {track.genre}
                    </span>
                  </>
                )}
                {/* The favourite lives on the identity block, next to the album
                    and the genre: it is a note about this song, not part of the
                    transport, so it does not take a key in the deck's own row.
                    The sleep timer rides beside it for the same reason, and
                    this is the row with the width to spell its mode out. */}
                <div className="ml-auto shrink-0 flex items-center gap-1.5">
                  <SleepTimerBadge choice={sleepTimer} startedAt={sleepTimerStartedAt} />
                  <button
                    type="button"
                    onClick={() => triggerButtonHaptic('favorite', onToggleFavorite)}
                    aria-label={isFavorite ? t.deck.favoriteRemove : t.deck.favoriteAdd}
                    aria-pressed={isFavorite}
                    title={isFavorite ? t.deck.favoriteRemove : t.deck.favoriteAdd}
                    className={`shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-lg border-0 bg-transparent transition-colors active:scale-90 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] relative after:absolute after:content-[''] after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2 ${
                      isFavorite
                        ? 'text-[var(--signal)]'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-[var(--signal)]'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>
          </div>

          {/* Biometric DSP + Dark Mode Tactile Keys with Deep Physical Elevation */}
          <div className="flex items-center justify-between gap-2">
            {/* The plate hugs the icon and the mode name: as a flex-1 it took
                every free pixel of the row (261px of nothing around two words)
                and read as a slab. The keys beside it keep the right edge. */}
            <button
              type="button"
              onClick={handleBioTap}
              aria-label={t.deck.dspBioAria}
              className={`group relative flex items-center gap-0.5 border-0 bg-transparent px-1.5 h-9 rounded-none after:absolute after:content-[''] after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2 transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--signal)] cursor-pointer shrink-0 text-[#111317] dark:text-white ${
                bioPulse ? 'scale-95' : ''
              }`}
            >
              <DeckPlate
                clipPath={TWO_CORNER_CLIP}
                face="bg-gradient-to-b from-white to-[#EAECEF] dark:from-[#2D323E] dark:to-[#1C1F28] group-hover:from-[#F6F7F9] group-hover:to-[#E2E5EA] dark:group-hover:from-[#333844] dark:group-hover:to-[#1E2129]"
              />
              <svg
                viewBox="0 0 48 48"
                className={`relative w-4 h-4 shrink-0 transition-colors duration-200 ${
                  budsCharge !== null ? 'max-[460px]:hidden' : ''
                } ${
                  pureDirect
                    ? 'text-[var(--signal)]'
                    : analogWarmth
                      ? 'text-[#111317] dark:text-white'
                      : 'text-neutral-600 dark:text-neutral-400'
                }`}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              >
                <path d="M24 6C14.059 6 6 14.059 6 24c0 3.5.9 6.8 2.5 9.6" />
                <path d="M40.8 17.5C38.2 10.7 31.6 6 24 6" />
                <path d="M42 24c0 4.2-1.4 8-3.8 11.1" />
                <path d="M24 11c-7.2 0-13 5.8-13 13 0 4.4 1.7 8.4 4.5 11.3" />
                <path d="M37 24c0-5.5-3.5-10.2-8.4-12" />
                <path d="M24 16c-4.4 0-8 3.6-8 8 0 3.7 2 7 5 8.8" />
                <path d="M32 24c0-3.3-2-6.1-4.8-7.4" />
                <path d="M24 21c-1.7 0-3 1.3-3 3 0 3.4 1.2 6.6 3.5 9" />
              </svg>
              <div className="relative text-left min-w-0">
                <div className="font-mono text-[7px] text-neutral-500 dark:text-neutral-400 leading-none">
                  {t.deck.dsp}
                </div>
                <div
                  className={`font-mono text-[9px] font-semibold text-[#111317] dark:text-white truncate leading-none ${
                    budsCharge !== null ? 'max-[460px]:hidden' : ''
                  }`}
                >
                  {pureDirect
                    ? t.deck.dspDirect
                    : analogWarmth
                      ? t.deck.dspWarmth
                      : t.deck.dspStandard}
                </div>
              </div>
            </button>

            {/* Earbuds: the glyph sits beside the DSP key whenever the shell can
                open the socket, and the charge appears once a pair reports it.
                The strip spells both buds out; this one number is the weaker. */}
            {buds?.supported && (
              <span
                role="img"
                aria-label={budsTitle}
                title={budsTitle}
                className="shrink-0 inline-flex items-center gap-1"
              >
                {/* Two buds, filled and splayed: the outlined pair read as
                    scissors at 14px, and touching heads merged into one blob. */}
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className={`w-4 h-4 shrink-0 transition-colors ${chargeShadowClass} ${
                    budsConnected
                      ? 'text-[var(--signal)]'
                      : 'text-neutral-400 dark:text-neutral-500'
                  }`}
                >
                  <circle cx="7.4" cy="8" r="4" fill="currentColor" />
                  <path
                    d="M7.8 11.4 9 18.2"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    fill="none"
                  />
                  <circle cx="16.6" cy="8" r="4" fill="currentColor" />
                  <path
                    d="M16.2 11.4 15 18.2"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
                {/* Both numbers spelled out need ~130px; the 338px window leaves
                    ~19px in a 232px row, so there the percent signs go and the
                    pair prints as L100·R100. What pays for it: the DSP key drops
                    its glyph and its mode word (it keeps `DSP`) and `Text` drops
                    its word, so the cover screen never shows a bare pair. */}
                {budsCharge !== null && (
                  <>
                    <span aria-hidden="true" className={`${chargeBracketClass} border-l-[1.5px] border-y-[1.5px]`} />
                    <span
                      className={`hidden min-[460px]:inline font-mono text-[10px] font-semibold leading-none tabular-nums whitespace-nowrap ${chargeShadowClass}`}
                    >
                      {budsCharge.parts.map((part, index) => (
                        <span key={part.label}>
                          {index > 0 && <span className={chargeInkClass}> · </span>}
                          <span className={chargeInkClass}>{part.label}</span>{' '}
                          <span className={chargeToneClass(part.tone)}>{part.fullValue}</span>
                        </span>
                      ))}
                    </span>
                    <span
                      className={`min-[460px]:hidden font-mono text-[10px] font-semibold leading-none tabular-nums whitespace-nowrap ${chargeShadowClass}`}
                    >
                      {budsCharge.parts.map((part, index) => (
                        <span key={part.label}>
                          {index > 0 && <span className={chargeInkClass}>·</span>}
                          <span className={chargeInkClass}>{part.label}</span>
                          <span className={chargeToneClass(part.tone)}>{part.shortValue}</span>
                        </span>
                      ))}
                    </span>
                    <span aria-hidden="true" className={`${chargeBracketClass} border-r-[1.5px] border-y-[1.5px]`} />
                  </>
                )}
              </span>
            )}

            <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleLyricsClick}
              onPointerDown={startLyricsAppPress}
              onPointerMove={moveLyricsAppPress}
              onPointerUp={cancelLyricsAppPress}
              onPointerCancel={cancelLyricsAppPress}
              onPointerLeave={cancelLyricsAppPress}
              aria-label={showLyrics ? t.deck.lyricsHide : t.deck.lyricsShow}
              aria-pressed={showLyrics}
              title={onOpenLyricsApp ? t.deck.lyricsAppHint : undefined}
              className={`group relative flex items-center justify-center gap-0.5 border-0 bg-transparent px-1.5 h-9 rounded-none after:absolute after:content-[''] after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2 transition-all active:scale-95 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                showLyrics ? 'text-[var(--signal-ink)]' : 'text-[#111317] dark:text-white'
              }`}
            >
              <DeckPlate
                clipPath={TWO_CORNER_CLIP}
                face={`transition-colors ${
                  showLyrics
                    ? 'bg-gradient-to-b from-[var(--signal-hi)] to-[var(--signal-lo)]'
                    : 'bg-gradient-to-b from-white to-[#EAECEF] dark:from-[#2D323E] dark:to-[#1C1F28] group-hover:from-[#F6F7F9] group-hover:to-[#E2E5EA] dark:group-hover:from-[#333844] dark:group-hover:to-[#1E2129]'
                }`}
              />
              <FileText className={`relative w-3.5 h-3.5 shrink-0 ${showLyrics ? 'text-[var(--signal-ink)]' : 'text-[var(--signal)]'}`} />
              {/* With a charge on the row the key keeps the glyph only: the
                  word costs 24px a 340px window does not have. */}
              <span
                className={`relative text-[10px] font-semibold tracking-tight whitespace-nowrap ${
                  budsCharge !== null ? 'max-[460px]:hidden' : ''
                }`}
              >
                {t.deck.lyricsBtn}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleDark}
              aria-label={isDark ? t.app.toLight : t.app.toDark}
              className="group relative flex items-center justify-center gap-0.5 border-0 bg-transparent text-[var(--signal)] transition-all active:scale-95 cursor-pointer px-1.5 h-9 shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--signal)] after:absolute after:content-[''] after:left-1/2 after:top-1/2 after:h-11 after:w-11 after:-translate-x-1/2 after:-translate-y-1/2"
            >
              {/* The plate is a child, not the button's own background: a
                  clip-path on the button would also clip the 44px hit area. */}
              <DeckPlate
                clipPath={TWO_CORNER_CLIP}
                face="bg-gradient-to-b from-white to-[#EAECEF] dark:from-[#2D323E] dark:to-[#1C1F28] group-hover:from-[#F6F7F9] group-hover:to-[#E2E5EA] dark:group-hover:from-[#333844] dark:group-hover:to-[#1E2129]"
              />
              {isDark ? (
                <Sun className="relative w-3.5 h-3.5 text-[var(--signal-on-plate)]" />
              ) : (
                <Moon className="relative w-3.5 h-3.5 text-[var(--signal-on-plate)]" />
              )}
              {/* Under 360 the word goes before a plate starts clipping the
                  row, and only while the charge is spending width. */}
              <span
                className={`relative text-[10px] font-semibold tracking-tight whitespace-nowrap ${
                  budsCharge !== null ? 'max-[360px]:hidden' : ''
                } ${isDark ? 'text-white' : 'text-[#111317]'}`}
              >
                {isDark ? t.deck.themeLight : t.deck.themeDark}
              </span>
            </button>
            </div>
          </div>
        </div>
      </div>

      {/* Full-Width Centered Primary Transport Controls Row. */}
      {/* The play key hangs over its neighbours: the wider boxes on the phone
          pay for it with the two margins below, so the DSP row above and the
          seek row below keep their distance. */}
      <div
        className="deck-transport relative flex items-center justify-center gap-1 px-2 mb-1.5 min-[460px]:mb-0.5"
        // One factor for the whole row: every key and glyph reads it, so the
        // sizes stay one knob instead of four numbers kept in step by hand.
        style={{ ['--ts' as string]: TRANSPORT_SCALE_VALUE[transportScale] }}
      >
        <button
          type="button"
          onClick={() => triggerButtonHaptic('shuffle', onToggleShuffle)}
          aria-label={t.deck.shuffle}
          aria-pressed={shuffle}
          className={`haptic-btn ${frameClass} w-[calc(44px*var(--ts))] h-[calc(44px*var(--ts))] min-[460px]:w-[calc(50px*var(--ts))] min-[460px]:h-[calc(50px*var(--ts))] rounded-xl flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
            activeHapticBtn === 'shuffle' ? 'is-haptic-active' : ''
          } ${
            shuffle
              ? 'bg-[var(--signal)]/15 text-[var(--signal)] shadow-inner'
              : 'text-neutral-500 dark:text-neutral-400 hover:bg-neutral-200/70 dark:hover:bg-white/10 hover:text-[#111317] dark:hover:text-white'
          }`}
        >
          <Shuffle className="w-[calc(26px*var(--ts))] h-[calc(26px*var(--ts))] min-[460px]:w-[calc(28px*var(--ts))] min-[460px]:h-[calc(28px*var(--ts))] relative z-10" />
        </button>

        <button
          type="button"
          onClick={() => triggerButtonHaptic('prev', onPrev)}
          aria-label={t.deck.prev}
          aria-keyshortcuts="p Shift+ArrowLeft"
          className={`${TRANSPORT_KEY} ${frameClass} w-[calc(60px*var(--ts))] min-[460px]:w-[calc(68px*var(--ts))] aspect-square ${activeHapticBtn === 'prev' ? 'is-haptic-active' : ''}`}
        >
          <SkipBack className="w-[calc(38px*var(--ts))] h-[calc(38px*var(--ts))] min-[460px]:w-[calc(40px*var(--ts))] min-[460px]:h-[calc(40px*var(--ts))] fill-current relative z-10" />
        </button>

        <button
          type="button"
          onClick={() => triggerButtonHaptic('play', onTogglePlay)}
          aria-label={isPlaying ? t.deck.pause : t.deck.play}
          aria-keyshortcuts="Space k"
          // 92px of surface in a 76px row: the negative margin keeps the deck's
          // height intact (the covers pay for nothing) and lets the key hang
          // over its neighbours, which is half of why it reads as floating. The
          // square comes from aspect-ratio, not a second size utility, so a
          // narrow phone that shrinks the row leaves the key round instead of
          // squashing it into an ellipse.
          className={`${TRANSPORT_KEY} ${frameClass} transport-play -my-[calc(8px*var(--ts))] w-[calc(92px*var(--ts))] min-[460px]:w-[calc(100px*var(--ts))] aspect-square ${activeHapticBtn === 'play' ? 'is-haptic-active' : ''}`}
        >
          {isPlaying ? (
            <Pause className="w-[calc(62px*var(--ts))] h-[calc(62px*var(--ts))] min-[460px]:w-[calc(68px*var(--ts))] min-[460px]:h-[calc(68px*var(--ts))] stroke-[2.2] relative z-10" />
          ) : (
            <Play className="w-[calc(62px*var(--ts))] h-[calc(62px*var(--ts))] min-[460px]:w-[calc(68px*var(--ts))] min-[460px]:h-[calc(68px*var(--ts))] ml-0.5 stroke-[2.2] relative z-10" />
          )}
        </button>

        <button
          type="button"
          onClick={() => triggerButtonHaptic('next', onNext)}
          aria-label={t.deck.next}
          aria-keyshortcuts="n Shift+ArrowRight"
          className={`${TRANSPORT_KEY} ${frameClass} w-[calc(60px*var(--ts))] min-[460px]:w-[calc(68px*var(--ts))] aspect-square ${activeHapticBtn === 'next' ? 'is-haptic-active' : ''}`}
        >
          <SkipForward className="w-[calc(38px*var(--ts))] h-[calc(38px*var(--ts))] min-[460px]:w-[calc(40px*var(--ts))] min-[460px]:h-[calc(40px*var(--ts))] fill-current relative z-10" />
        </button>

        <button
          type="button"
          onClick={() => triggerButtonHaptic('repeat', onCycleRepeat)}
          aria-label={`${t.deck.repeatAria}: ${repeat}`}
          className={`haptic-btn ${frameClass} w-[calc(44px*var(--ts))] h-[calc(44px*var(--ts))] min-[460px]:w-[calc(50px*var(--ts))] min-[460px]:h-[calc(50px*var(--ts))] rounded-xl flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
            activeHapticBtn === 'repeat' ? 'is-haptic-active' : ''
          } ${
            repeat !== 'off'
              ? 'bg-[var(--signal)]/15 text-[var(--signal)] shadow-inner'
              : 'text-neutral-500 dark:text-neutral-400 hover:bg-neutral-200/70 dark:hover:bg-white/10 hover:text-[#111317] dark:hover:text-white'
          }`}
        >
          {repeat === 'one' ? (
            <Repeat1 className="w-[calc(26px*var(--ts))] h-[calc(26px*var(--ts))] min-[460px]:w-[calc(28px*var(--ts))] min-[460px]:h-[calc(28px*var(--ts))] relative z-10" />
          ) : (
            <Repeat className="w-[calc(26px*var(--ts))] h-[calc(26px*var(--ts))] min-[460px]:w-[calc(28px*var(--ts))] min-[460px]:h-[calc(28px*var(--ts))] relative z-10" />
          )}
        </button>

      </div>

      {/* Seek ladder: played part solid signal, the rest dashed rail ticks, glowing
          playhead on top. The clock rides the ends of this 28px row: pinned over
          the transport it used to print on top of shuffle and repeat as soon as
          the card narrowed, and a row of its own would cost the carousel air. */}
      <div className="deck-seek px-4 mb-2 min-[460px]:mb-1 flex items-center gap-2">
        <span
          aria-hidden="true"
          className="shrink-0 font-mono text-[9.5px] font-medium tabular-nums tracking-tight text-neutral-600 dark:text-neutral-400"
        >
          {formatTime(currentTime)}
        </span>
        <div className="relative flex-1 min-w-0 flex items-center h-7 rounded-full focus-within:ring-2 focus-within:ring-[var(--signal)]">
          <div
            aria-hidden="true"
            className="w-full h-[8px] overflow-hidden rounded-full"
            style={{
              backgroundImage: `repeating-linear-gradient(90deg, ${railInk} 0px, ${railInk} 3px, transparent 3px, transparent 6px)`,
            }}
          >
            <div
              className="h-full rounded-r-full bg-gradient-to-r from-[var(--signal-lo)] to-[var(--signal-hi)] transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 h-[11px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-1 ring-black/30 shadow-[0_0_8px_rgba(var(--signal-rgb),0.85)] transition-[left] duration-100 dark:ring-white/30"
            style={{ left: `${progressPct}%` }}
          />
          {/* The rail row keeps its 28px drawn height; only the input grows 8px
              each way, so the grab band is 44px like the AGC latch. It needs a
              stacking step: the dock below paints over its own top padding and
              would swallow the bottom 6px of the band. */}
          <input
            type="range"
            aria-label={t.deck.seekAria}
            aria-valuetext={t.deck.seekValue
              .replace('{current}', formatTime(currentTime))
              .replace('{total}', formatTime(duration))}
            min={0}
            max={Math.max(1, duration)}
            step={0.1}
            value={currentTime}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="hifi-slider absolute inset-x-0 -top-[8px] -bottom-[8px] z-10 w-full opacity-0 cursor-pointer"
          />
        </div>
        <span
          aria-hidden="true"
          className="shrink-0 font-mono text-[9.5px] font-medium tabular-nums tracking-tight text-neutral-600 dark:text-neutral-400"
        >
          -{formatTime(Math.max(0, duration - currentTime))}
        </span>
      </div>

      {/* Bottom Monochrome Android Function Dock. It stays pinned to the bottom
          of the viewport: on a landscape phone the deck is taller than the
          screen, and the queue sheet reserves the dock height from the bottom.
          In flow the bar ended 40+ px below the fold and the sheet's scrim sat
          over it. The bar spans the window edge to edge: an opaque band of its
          own keeps scrolled content from showing through. */}
      <div
        ref={dockRef}
        // The bar is `fixed`, so it is the containing block of the analyzer
        // strip below: with `static` the strip climbed to `.deck-shell` and
        // 402x448 of spectrum painted over the dial, the title and the transport.
        className="deck-dock fixed inset-x-0 bottom-0 z-20 isolate pt-2 border-t border-[#DCDFE6] dark:border-white/10 bg-[#F2F3F5] dark:bg-[#191B22] flex items-center justify-between gap-1">
        {/* The spectrum runs behind the dock: the tallest strip in the deck, so
            the bars are actually visible, and it sits behind the frameless dock
            icons, whose drop shadow keeps them legible over the bars. */}
        <div
          aria-hidden="true"
          // `inset-0` starts at the top border, so the tallest bars ended a few
          // pixels from the divider and read as cut by it. The strip now starts
          // below the rule, so its full height is inside the dock, and that air
          // follows the dock's own inset (8px, 10px from sm) instead of a fixed
          // 8px that sat two pixels above the button row on desktop.
          className="pointer-events-none absolute inset-x-0 bottom-0 top-2 z-0 opacity-60"
          style={{
            maskImage:
              'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)',
          }}
        >
          <WaveStrip
            getSpectrumData={getSpectrumData}
            getWaveformData={getWaveformData}
            style={waveStyle}
            gain={spectrumGain}
            isPlaying={isPlaying}
            throttled={deepOledActive}
          />
        </div>
        {dockItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            {...dockPress(item.id)}
            className={`dock-item relative z-10 flex flex-1 min-w-0 flex-col items-center justify-center px-1 py-0.5 group cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--signal)] rounded-xl transition-transform duration-100 ${
              pressedDock === item.id ? 'scale-90 translate-y-[1px]' : ''
            }`}
          >
            <span
              className={`relative w-[44px] h-[44px] shrink-0 [&>svg]:w-[32px] [&>svg]:h-[32px] rounded-2xl flex items-center justify-center transition-all duration-150 ${
                item.active
                  ? 'text-[var(--signal)] [filter:drop-shadow(0_3px_3px_rgba(0,0,0,0.6))_drop-shadow(0_16px_26px_rgba(var(--signal-rgb),0.95))] scale-110'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-[#111317] dark:hover:text-white [filter:drop-shadow(0_3px_3px_rgba(0,0,0,0.65))_drop-shadow(0_14px_24px_rgba(0,0,0,0.8))] group-hover:scale-105'
              }`}
            >
              {item.icon}
              {item.badge && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-[var(--signal)] ring-2 ring-[#F2F3F5] dark:ring-[#191B22]"
                />
              )}
            </span>
            <span
              className={`mt-1 block max-w-full truncate text-[10px] font-semibold tracking-tight ${
                item.active ? 'text-[var(--signal)]' : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              {item.label}
            </span>
          </button>
        ))}
      </div>
      {/* The dock is out of flow: this keeps its measured height in the deck so
          the last row does not slide under the bar. */}
      <div aria-hidden="true" className="deck-dock-spacer shrink-0" style={{ height: dockHeight }} />
    </div>
  );
};
