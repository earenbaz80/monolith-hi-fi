import { Capacitor } from '@capacitor/core';
import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AudioLines,
  CloudDownload,
  Database,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Folder,
  FolderPlus,
  FolderSearch,
  Globe,
  ListMusic,
  Info,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings,
  Sliders,
  Speaker,
  Trash2,
  AlertTriangle,
  Upload,
  X,
} from 'lucide-react';
import {
  APP_CREATED_DATE,
  APP_NAME,
  APP_VERSION,
  AUTHOR_NAME,
  DEFAULT_UPDATE_FEED_URL,
  TARGET_PLATFORMS_LABEL,
} from '../config/appInfo';
import { DeepOledPreference, useDeepOled } from '../context/DeepOledContext';
import { useI18n } from '../context/LanguageContext';
import { LanguageCode } from '../i18n/translations';
import type { ImportProgress } from '../services/importBatch';
import { LibraryFolderRecord } from '../services/localLibraryDb';
import { isLyricsAppTemplate, LYRICS_APP_PRESETS } from '../services/lyricsApp';
import { supportsDirectoryPicker } from '../services/libraryFolderScanner';
import { safFolderAvailable } from '../services/nativeSafFolder';
import { UpdateCheckResult, UpdateStatus } from '../services/updateChecker';
import { formatBytes, storagePressure, type LibraryHealth } from '../services/libraryHealth';
import { isNativeShell, openExternalUrl } from '../utils/platform';
import { BudsCard } from './BudsCard';
import type { BudsState } from '../hooks/useBuds';
import { GainMode } from '../types/audio';
import { OutputDevice } from '../utils/outputDevices';
import { ThemeId } from '../utils/theme';
import { WAVE_STYLES, WaveStyle } from '../utils/waveStyle';
import {
  TRANSPORT_FRAMES,
  TRANSPORT_SCALES,
  type TransportFrame,
  type TransportScale,
} from '../utils/transportAppearance';
import type { LibraryBackupStatus, RestoreSummary } from '../utils/libraryBackup';
import { formatSleepRemaining, SLEEP_TIMER_CHOICES } from '../utils/sleepTimer';
import type { SleepTimerChoice } from '../utils/sleepTimer';

export type SettingsTab = 'general' | 'audio' | 'library' | 'about';

/** Brand names of the CRT schemes: they are style names, not UI copy. */
// A folder picker exists on the web and, through SAF, on Android. Only where
// neither is available (a native shell without the plugin) does the button fall
// back to picking songs, and then the copy has to say so.
const FOLDER_PICKER_USABLE =
  supportsDirectoryPicker(Capacitor.getPlatform()) || safFolderAvailable();

const THEME_BRAND: Record<'phosphor' | 'amber', string> = {
  phosphor: 'CRT Phosphor',
  amber: 'CRT Amber',
};

const WAVE_STYLE_LABEL: Record<
  WaveStyle,
  | 'waveStyleBars'
  | 'waveStyleMirror'
  | 'waveStyleLed'
  | 'waveStyleScope'
  | 'waveStyleRibbon'
  | 'waveStyleMatrix'
  | 'waveStyleRadial'
> = {
  bars: 'waveStyleBars',
  mirror: 'waveStyleMirror',
  led: 'waveStyleLed',
  scope: 'waveStyleScope',
  ribbon: 'waveStyleRibbon',
  matrix: 'waveStyleMatrix',
  radial: 'waveStyleRadial',
};

/** Tiny shape previews: the choice is visual, so a label alone would not do. */
const WAVE_GLYPHS: Record<WaveStyle, React.ReactNode> = {
  bars: (
    <g>
      <rect x="2" y="9" width="2" height="7" />
      <rect x="6" y="5" width="2" height="11" />
      <rect x="10" y="7" width="2" height="9" />
      <rect x="14" y="3" width="2" height="13" />
      <rect x="18" y="8" width="1.5" height="8" />
    </g>
  ),
  mirror: (
    <g>
      <rect x="2" y="7" width="2" height="6" />
      <rect x="2" y="2.5" width="2" height="3" />
      <rect x="2" y="14.5" width="2" height="3" />
      <rect x="7" y="4" width="2" height="12" />
      <rect x="12" y="6.5" width="2" height="7" />
      <rect x="17" y="5" width="2" height="10" />
    </g>
  ),
  led: (
    <g>
      <rect x="3" y="4" width="2" height="2" />
      <rect x="3" y="8" width="2" height="2" />
      <rect x="3" y="12" width="2" height="2" />
      <rect x="8" y="2" width="2" height="2" />
      <rect x="8" y="6" width="2" height="2" />
      <rect x="8" y="10" width="2" height="2" />
      <rect x="8" y="14" width="2" height="2" />
      <rect x="13" y="5" width="2" height="2" />
      <rect x="13" y="9" width="2" height="2" />
      <rect x="13" y="13" width="2" height="2" />
      <rect x="18" y="7" width="1.5" height="2" />
      <rect x="18" y="11" width="1.5" height="2" />
    </g>
  ),
  scope: <polyline points="1,11 4,5 7,14 10,7 13,13 16,6 19,10" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />,
  ribbon: <path d="M1 10 L5 5 L9 12 L13 7 L19 10 L13 14 L9 9 L5 15 Z" />,
  matrix: (
    <g>
      {[0, 1, 2].map((row) =>
        [0, 1, 2].map((col) => (
          <circle
            key={`${row}-${col}`}
            cx={4 + col * 6}
            cy={4 + row * 6}
            r={row === 2 ? 1.1 : 1.7}
            opacity={row === 0 ? 1 : row === 1 ? 0.75 : 0.5}
          />
        ))
      )}
    </g>
  ),
  radial: (
    <g>
      {[-56, -28, 0, 28, 56].map((angle, index) => (
        <rect
          key={angle}
          x="9.1"
          y={index % 2 === 0 ? 3 : 5}
          width="1.8"
          height={index % 2 === 0 ? 13 : 11}
          transform={`rotate(${angle} 10 16.5)`}
        />
      ))}
    </g>
  ),
};

const TRANSPORT_SCALE_LABEL: Record<
  TransportScale,
  'transportSizeSmall' | 'transportSizeNormal' | 'transportSizeLarge'
> = {
  small: 'transportSizeSmall',
  normal: 'transportSizeNormal',
  large: 'transportSizeLarge',
};

const TRANSPORT_FRAME_LABEL: Record<
  TransportFrame,
  'transportFrameNone' | 'transportFrameSquare' | 'transportFrameRound'
> = {
  none: 'transportFrameNone',
  square: 'transportFrameSquare',
  round: 'transportFrameRound',
};

const THEME_SWATCHES: { id: ThemeId; chassis: string; accent: string }[] = [
  { id: 'light', chassis: '#e4e7ed', accent: '#ff4d00' },
  { id: 'dark', chassis: '#1e2128', accent: '#ff4d00' },
  { id: 'phosphor', chassis: '#0b1a12', accent: '#38ff9c' },
  { id: 'amber', chassis: '#1a1207', accent: '#ffb437' },
];

interface SettingsModalProps {
  isOpen: boolean;
  /** True when the panel fills the right pane instead of the whole window. */
  paneMode?: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  theme: ThemeId;
  onSetTheme: (theme: ThemeId) => void;
  waveStyle: WaveStyle;
  onSetWaveStyle: (style: WaveStyle) => void;
  transportScale: TransportScale;
  onSetTransportScale: (scale: TransportScale) => void;
  transportFrame: TransportFrame;
  onSetTransportFrame: (frame: TransportFrame) => void;
  hapticFeedback: boolean;
  onToggleHapticFeedback: () => void;
  /** Android only: the phone's status bar drawn over the app. */
  statusBarVisible: boolean;
  onToggleStatusBar: () => void;
  statusBarOptionAvailable: boolean;
  oledDepthMode: boolean;
  onToggleOledDepthMode: () => void;
  gainMode: GainMode;
  onSelectGainMode: (mode: GainMode) => void;
  pureDirect: boolean;
  analogWarmth: boolean;
  onSelectDspProfile: (profile: 'standard' | 'warmth' | 'direct') => void;
  autoGain: boolean;
  autoGainTrimDb: number;
  perceivedLufs: number;
  onToggleAutoGain: () => void;
  crossfadeDuration: number;
  onChangeCrossfadeDuration: (seconds: number) => void;
  sleepTimer: SleepTimerChoice;
  sleepTimerRemainingMs: number | null;
  onSelectSleepTimer: (choice: SleepTimerChoice) => void;
  /** False on browsers whose AudioContext has no `setSinkId`. */
  outputSupported: boolean;
  outputDevices: OutputDevice[];
  outputDeviceId: string | null;
  onSelectOutputDevice: (deviceId: string) => void;
  onRefreshOutputDevices: () => void;
  /** Live state of the paired Galaxy Buds; the card hides itself off Android. */
  buds: BudsState;
  outputError: boolean;
  libraryFolders: LibraryFolderRecord[];
  localTracksCount: number;
  isScanningLibrary: boolean;
  /** Two-phase SAF scan in flight: the counter the button shows while it runs. */
  safScanProgress?: { phase: 'listing' | 'tags'; done: number; total: number } | null;
  includeSubfolders: boolean;
  onToggleIncludeSubfolders: () => void;
  autoScanFolders: boolean;
  onToggleAutoScanFolders: () => void;
  autoFetchMetadata: boolean;
  onToggleAutoFetchMetadata: () => void;
  onAddLibraryFolder: () => void;
  onRescanFolder: (folderId: string) => void;
  onScanAllFolders: () => void;
  /**
   * Optional: rereads the tags of the rows that were imported before the disc
   * number was kept. It is the scan's counter, so the button reports done/total
   * the same way while it runs.
   */
  onBackfillTrackNumbers?: () => void;
  trackNumberBackfillProgress?: { done: number; total: number } | null;
  isBackfillingTrackNumbers?: boolean;
  /** Counts of the last run: read, written, without TRCK, unreadable. */
  trackNumberBackfillSummary?: {
    scanned: number;
    updated: number;
    none: number;
    unreadable: number;
    failedWrites: number;
  } | null;
  /** Upkeep that used to sit over the track list and eat its rows. */
  libraryHealth: LibraryHealth;
  onRefreshLibraryHealth: () => void;
  pendingSourceCount: number;
  libraryPermissionPending: boolean;
  onRelinkSources: () => void;
  bulkRefreshPendingCount: number;
  onAcceptBulkRefresh: () => void;
  onDismissBulkRefresh: () => void;
  missingTrackCount: number;
  missingCoversCount: number;
  missingLyricsCount: number;
  isBatchDownloadingCovers: boolean;
  isBatchDownloadingLyrics: boolean;
  onRemoveMissingTracks: () => void;
  onDownloadAllMissingCovers: () => void;
  onDownloadAllMissingLyrics: () => void;
  onRemoveLibraryFolder: (folderId: string, options?: { removeTracks?: boolean }) => void;
  onTriggerImportFiles: () => void;
  onExportLibraryBackup: () => void;
  onImportLibraryBackup: (file: File) => void;
  libraryBackupStatus: LibraryBackupStatus;
  libraryBackupBusy: boolean;
  /** Set once a file was parsed; nothing is written until it is confirmed. */
  pendingLibraryRestore: RestoreSummary | null;
  onConfirmLibraryRestore: () => void;
  onCancelLibraryRestore: () => void;
  autoCheckEnabled: boolean;
  onToggleAutoCheck: () => void;
  updateFeedUrl: string;
  onSaveUpdateFeedUrl: (url: string) => void;
  /** URL template for the third-party lyrics app; empty when not set up. */
  lyricsAppUrl: string;
  onSaveLyricsAppUrl: (url: string) => void;
  updateStatus: UpdateStatus;
  updateResult: UpdateCheckResult | null;
  onCheckUpdatesNow: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  paneMode = false,
  initialTab = 'general',
  onClose,
  theme,
  onSetTheme,
  waveStyle,
  onSetWaveStyle,
  transportScale,
  onSetTransportScale,
  transportFrame,
  onSetTransportFrame,
  hapticFeedback,
  onToggleHapticFeedback,
  statusBarVisible,
  onToggleStatusBar,
  statusBarOptionAvailable,
  oledDepthMode,
  onToggleOledDepthMode,
  gainMode,
  onSelectGainMode,
  pureDirect,
  analogWarmth,
  onSelectDspProfile,
  autoGain,
  autoGainTrimDb,
  perceivedLufs,
  onToggleAutoGain,
  crossfadeDuration,
  onChangeCrossfadeDuration,
  sleepTimer,
  sleepTimerRemainingMs,
  onSelectSleepTimer,
  outputSupported,
  outputDevices,
  outputDeviceId,
  onSelectOutputDevice,
  onRefreshOutputDevices,
  buds,
  outputError,
  libraryFolders,
  localTracksCount,
  isScanningLibrary,
  libraryHealth,
  onRefreshLibraryHealth,
  pendingSourceCount,
  libraryPermissionPending,
  onRelinkSources,
  bulkRefreshPendingCount,
  onAcceptBulkRefresh,
  onDismissBulkRefresh,
  missingTrackCount,
  missingCoversCount,
  missingLyricsCount,
  isBatchDownloadingCovers,
  isBatchDownloadingLyrics,
  onRemoveMissingTracks,
  onDownloadAllMissingCovers,
  onDownloadAllMissingLyrics,
  safScanProgress,
  includeSubfolders,
  onToggleIncludeSubfolders,
  autoScanFolders,
  onToggleAutoScanFolders,
  autoFetchMetadata,
  onToggleAutoFetchMetadata,
  onAddLibraryFolder,
  onRescanFolder,
  onScanAllFolders,
  onBackfillTrackNumbers,
  trackNumberBackfillProgress = null,
  isBackfillingTrackNumbers = false,
  trackNumberBackfillSummary = null,
  onRemoveLibraryFolder,
  onTriggerImportFiles,
  onExportLibraryBackup,
  onImportLibraryBackup,
  libraryBackupStatus,
  libraryBackupBusy,
  pendingLibraryRestore,
  onConfirmLibraryRestore,
  onCancelLibraryRestore,
  autoCheckEnabled,
  onToggleAutoCheck,
  updateFeedUrl,
  onSaveUpdateFeedUrl,
  lyricsAppUrl,
  onSaveLyricsAppUrl,
  updateStatus,
  updateResult,
  onCheckUpdatesNow,
}) => {
  const { lang, setLang, languages, dir, t } = useI18n();
  const themeLabel = (id: ThemeId) =>
    id === 'light' ? t.settings.themeLight : id === 'dark' ? t.settings.themeDark : THEME_BRAND[id];
  const {
    active: deepOledActive,
    preference: deepOledPreference,
    reason: deepOledReason,
    batteryLevel,
    setPreference: setDeepOledPreference,
  } = useDeepOled();

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [feedDraft, setFeedDraft] = useState(updateFeedUrl);
  const [lyricsAppDraft, setLyricsAppDraft] = useState(lyricsAppUrl);
  const [lyricsAppInvalid, setLyricsAppInvalid] = useState(false);
  const [showFeedConfig, setShowFeedConfig] = useState(false);
  const [confirmingFolderRemovalId, setConfirmingFolderRemovalId] = useState<string | null>(null);
  /** Upkeep writes: dropping the tracks a scan could not find is not undoable. */
  const [confirmingMissingRemoval, setConfirmingMissingRemoval] = useState(false);
  const healthPressure = libraryHealth.storage
    ? storagePressure(libraryHealth.storage.usage, libraryHealth.storage.quota)
    : null;
  const crossfadeId = useId();
  const outputSelectId = useId();
  const langSelectId = useId();
  const lyricsAppErrorId = useId();

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    setFeedDraft(updateFeedUrl);
  }, [updateFeedUrl]);

  useEffect(() => {
    setLyricsAppDraft(lyricsAppUrl);
    setLyricsAppInvalid(false);
  }, [lyricsAppUrl]);

  // Modal focus management: move focus inside on open, keep Tab inside the
  // dialog, and hand focus back to whatever opened it on close.
  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const node = dialogRef.current;
    node?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !node) return;

      const focusable = Array.from(
        node.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      previouslyFocused?.focus?.();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  let formattedCreatedDate = APP_CREATED_DATE;
  try {
    const parsed = new Date(`${APP_CREATED_DATE}T12:00:00Z`);
    formattedCreatedDate = new Intl.DateTimeFormat(lang, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(parsed);
  } catch {
    // keep ISO fallback
  }

  let formattedLastChecked = t.about.neverChecked;
  if (updateResult?.checkedAt) {
    try {
      formattedLastChecked = new Intl.DateTimeFormat(lang, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(updateResult.checkedAt));
    } catch {
      formattedLastChecked = new Date(updateResult.checkedAt).toLocaleString();
    }
  }

  const handleFeedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = feedDraft.trim() || DEFAULT_UPDATE_FEED_URL;
    onSaveUpdateFeedUrl(trimmed);
    setFeedDraft(trimmed);
  };

  const handleLyricsAppSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = lyricsAppDraft.trim();
    // A template the shell cannot open would only make the held Lyrics key do
    // nothing, so it is refused here instead of being stored and forgotten.
    if (!isLyricsAppTemplate(trimmed)) {
      setLyricsAppInvalid(true);
      return;
    }
    setLyricsAppInvalid(false);
    onSaveLyricsAppUrl(trimmed);
    setLyricsAppDraft(trimmed);
  };

  const handleReloadToApply = () => {
    window.location.reload();
  };

  const activeDspProfile: 'standard' | 'warmth' | 'direct' = pureDirect
    ? 'direct'
    : analogWarmth
      ? 'warmth'
      : 'standard';

  const crossfadePct = (crossfadeDuration / 10) * 100;
  const trimLabel = `${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)} dB`;

  const deepOledStatusText =
    deepOledReason === 'battery'
      ? `${t.oled.deepOledBattery}${
          batteryLevel !== null ? ` (${Math.round(batteryLevel * 100)}%)` : ''
        }`
      : deepOledReason === 'idle'
        ? t.oled.deepOledIdle
        : deepOledReason === 'hidden'
          ? t.oled.deepOledHidden
          : deepOledReason === 'manual'
            ? t.oled.deepOledManual
            : deepOledPreference === 'auto'
              ? t.oled.deepOledAuto
              : t.oled.deepOledOff;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      tabIndex={-1}
      dir={dir}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`${
        paneMode
          ? 'absolute inset-0 z-30 flex items-stretch justify-stretch p-0'
          : 'fixed inset-0 z-50 flex items-center justify-center p-4'
      } ${deepOledActive ? 'bg-black/90' : 'bg-black/60 backdrop-blur-sm'}`}
    >
      <div
        className={`w-full flex flex-col border border-black/10 dark:border-white/12 overflow-hidden transition-colors ${
          paneMode ? 'h-full max-h-none rounded-none' : 'max-w-lg max-h-[88dvh] rounded-2xl shadow-[0_28px_70px_rgba(0,0,0,0.45)]'
        } ${
          deepOledActive
            ? 'bg-black text-white'
            : 'bg-[#F2F3F5] dark:bg-[#191B22] text-[#111317] dark:text-[#F3F4F6]'
        }`}
      >
        {/* Modal Header */}
        <div className="px-5 pt-5 pb-3.5 border-b border-black/10 dark:border-white/10 shrink-0">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <Settings className="w-4 h-4 text-[var(--signal)] shrink-0" />
              <h2
                id="settings-modal-title"
                className="font-display text-lg font-bold uppercase tracking-wide truncate"
              >
                {t.settings.title}
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={t.about.close}
              className="w-9 h-9 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--signal)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Segmented Section Tabs inside Settings. chamfer-slot is the 9px
              recess (4px gutter + the tab's 5px cut): the two chamfers stay
              parallel along the diagonal, so the gutter reads as one piece. */}
          <div
            role="tablist"
            aria-label={t.settings.title}
            className="mt-3.5 grid grid-cols-2 gap-1 p-1 chamfer-slot bg-[#E2E5EC] dark:bg-[#23262F]"
          >
            {(
              [
                {
                  id: 'general' as const,
                  label: t.settings.tabGeneral,
                  icon: <Globe className="w-3.5 h-3.5 shrink-0" />,
                },
                {
                  id: 'audio' as const,
                  label: t.settings.tabAudio,
                  icon: <Sliders className="w-3.5 h-3.5 shrink-0" />,
                },
                {
                  id: 'library' as const,
                  label: t.settings.tabLibrary,
                  icon: <Folder className="w-3.5 h-3.5 shrink-0" />,
                },
                {
                  id: 'about' as const,
                  label: t.settings.tabAbout,
                  icon: <Info className="w-3.5 h-3.5 shrink-0" />,
                },
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[38px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--signal)] ${
                    selected
                      ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] shadow-sm'
                      : 'text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.id === 'about' && updateStatus === 'available' && (
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        selected ? 'bg-white' : 'bg-[var(--signal)]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Section Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {activeTab === 'general' && (
            <div className="divide-y divide-black/10 dark:divide-white/10">
              {/* Language Selector */}
              <div className="py-3.5 first:pt-0 flex items-center justify-between gap-3">
                <label htmlFor={langSelectId} className="min-w-0">
                  <div className="text-xs font-semibold">{t.app.languageLabel}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.settings.appearanceTitle}
                  </div>
                </label>

                <select
                  id={langSelectId}
                  value={lang}
                  onChange={(e) => setLang(e.target.value as LanguageCode)}
                  className="h-9 px-3 rounded-lg bg-white dark:bg-[#23262F] text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] border border-black/10 dark:border-white/12 focus:outline-none focus:ring-1 focus:ring-[var(--signal)] cursor-pointer shrink-0"
                >
                  {languages.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.nativeName} ({opt.shortLabel})
                    </option>
                  ))}
                </select>
              </div>

              {/* Colour scheme */}
              <div className="py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.settings.themeLabel}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {themeLabel(theme)}
                    </div>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-widest text-neutral-400">
                    {theme === 'phosphor' || theme === 'amber' ? 'CRT' : 'STUDIO'}
                  </span>
                </div>

                <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                  {THEME_SWATCHES.map((option) => {
                    const active = option.id === theme;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => onSetTheme(option.id)}
                        aria-pressed={active}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left text-[11px] font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--signal)] bg-white dark:bg-[#090A0C] text-[#111317] dark:text-white shadow-sm'
                            : 'border-transparent bg-[#E2E5EC] dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-6 h-4 rounded-[4px] border border-black/25 dark:border-white/25 shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${option.chassis} 0%, ${option.chassis} 58%, ${option.accent} 58%, ${option.accent} 100%)`,
                          }}
                        />
                        <span className="truncate">{themeLabel(option.id)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transport key size */}
              <div className="py-3.5">
                <div className="text-xs font-semibold">{t.settings.transportSizeLabel}</div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {t.settings.transportSizeDesc}
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                  {TRANSPORT_SCALES.map((sizeId) => {
                    const active = sizeId === transportScale;
                    return (
                      <button
                        key={sizeId}
                        type="button"
                        onClick={() => onSetTransportScale(sizeId)}
                        aria-pressed={active}
                        className={`flex items-center justify-center px-2 py-2 rounded-xl border text-center text-[11px] font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--signal)] bg-white dark:bg-[#090A0C] text-[#111317] dark:text-white shadow-sm'
                            : 'border-transparent bg-[#E2E5EC] dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        <span className="truncate">{t.settings[TRANSPORT_SCALE_LABEL[sizeId]]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transport key frame */}
              <div className="py-3.5">
                <div className="text-xs font-semibold">{t.settings.transportFrameLabel}</div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {t.settings.transportFrameDesc}
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                  {TRANSPORT_FRAMES.map((frameId) => {
                    const active = frameId === transportFrame;
                    return (
                      <button
                        key={frameId}
                        type="button"
                        onClick={() => onSetTransportFrame(frameId)}
                        aria-pressed={active}
                        className={`flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl border text-center text-[11px] font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--signal)] bg-white dark:bg-[#090A0C] text-[#111317] dark:text-white shadow-sm'
                            : 'border-transparent bg-[#E2E5EC] dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        {/* Preview of the plate the key gets in the deck. */}
                        <span
                          aria-hidden="true"
                          className={`w-4 h-4 shrink-0 ${
                            frameId === 'none'
                              ? 'border border-dashed border-current opacity-50 rounded-[4px]'
                              : `transport-frame ${
                                  frameId === 'square'
                                    ? 'transport-frame-square'
                                    : 'transport-frame-round'
                                }`
                          }`}
                        />
                        <span className="truncate">{t.settings[TRANSPORT_FRAME_LABEL[frameId]]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dock analyzer shape */}
              <div className="py-3.5">
                <div className="text-xs font-semibold">{t.settings.waveStyleLabel}</div>

                <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                  {WAVE_STYLES.map((styleId) => {
                    const active = styleId === waveStyle;
                    return (
                      <button
                        key={styleId}
                        type="button"
                        onClick={() => onSetWaveStyle(styleId)}
                        aria-pressed={active}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left text-[11px] font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'border-[var(--signal)] bg-white dark:bg-[#090A0C] text-[#111317] dark:text-white shadow-sm'
                            : 'border-transparent bg-[#E2E5EC] dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 20 20"
                          className={`w-4 h-4 shrink-0 ${active ? 'text-[var(--signal)]' : 'text-current'}`}
                          fill="currentColor"
                        >
                          {WAVE_GLYPHS[styleId]}
                        </svg>
                        <span className="truncate">{t.settings[WAVE_STYLE_LABEL[styleId]]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Status Bar Toggle (Android only: the deck owns the whole screen) */}
              {statusBarOptionAvailable && (
                <div className="py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.settings.statusBarLabel}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {t.settings.statusBarDesc}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={statusBarVisible}
                    aria-label={t.settings.statusBarLabel}
                    onClick={onToggleStatusBar}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                      statusBarVisible ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                        statusBarVisible
                          ? dir === 'rtl'
                            ? '-translate-x-5'
                            : 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {/* Haptic Feedback Toggle */}
              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{t.settings.hapticFeedbackLabel}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.settings.hapticFeedbackDesc}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hapticFeedback}
                  aria-label={t.settings.hapticFeedbackLabel}
                  onClick={onToggleHapticFeedback}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                    hapticFeedback ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                      hapticFeedback
                        ? dir === 'rtl'
                          ? '-translate-x-5'
                          : 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* OLED Depth Mode Toggle */}
              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{t.settings.oledDepthLabel}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.settings.oledDepthDesc}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={oledDepthMode}
                  aria-label={t.settings.oledDepthLabel}
                  onClick={onToggleOledDepthMode}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                    oledDepthMode ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                      oledDepthMode
                        ? dir === 'rtl'
                          ? '-translate-x-5'
                          : 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Deep OLED Mode */}
              <div className="py-3.5 last:pb-0 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.settings.deepOledLabel}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {t.settings.deepOledDesc}
                    </div>
                  </div>
                  <span className="font-mono text-[10px] font-semibold text-[var(--signal-text)] uppercase shrink-0 tabular-nums">
                    {deepOledStatusText}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 p-1 chamfer-slot bg-[#E2E5EC] dark:bg-[#23262F]">
                  {(['auto', 'on', 'off'] as DeepOledPreference[]).map((pref) => {
                    const active = deepOledPreference === pref;
                    const label =
                      pref === 'auto'
                        ? 'AUTO'
                        : pref === 'on'
                          ? 'ON'
                          : t.deck.off;
                    return (
                      <button
                        key={pref}
                        type="button"
                        onClick={() => setDeepOledPreference?.(pref)}
                        aria-pressed={active}
                        className={`py-2 rounded-lg font-mono text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--signal)] ${
                          active
                            ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] shadow-sm'
                            : 'text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Third-party lyrics app: held down, the Lyrics key leaves for it. */}
              <div className="py-3.5 last:pb-0 space-y-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{t.settings.lyricsAppTitle}</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.settings.lyricsAppDesc}
                  </div>
                </div>

                <form onSubmit={handleLyricsAppSubmit} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="url"
                    value={lyricsAppDraft}
                    onChange={(e) => {
                      setLyricsAppDraft(e.target.value);
                      setLyricsAppInvalid(false);
                    }}
                    placeholder={t.settings.lyricsAppPlaceholder}
                    aria-label={t.settings.lyricsAppTitle}
                    aria-invalid={lyricsAppInvalid || undefined}
                    aria-describedby={lyricsAppInvalid ? lyricsAppErrorId : undefined}
                    className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111318] border font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-[var(--signal)] ${
                      lyricsAppInvalid
                        ? 'border-[var(--error)]'
                        : 'border-black/15 dark:border-white/15'
                    }`}
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {t.about.saveFeed}
                  </button>
                  {lyricsAppUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setLyricsAppDraft('');
                        setLyricsAppInvalid(false);
                        onSaveLyricsAppUrl('');
                      }}
                      aria-label={t.lib.clear}
                      title={t.lib.clear}
                      className="p-1.5 rounded-lg text-neutral-500 hover:text-[#111317] dark:text-neutral-400 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </form>

                {/* One tap picks a known site; the field above keeps taking any
                    other template for apps that are not in this list. */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {LYRICS_APP_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={lyricsAppUrl === preset.template}
                      onClick={() => {
                        setLyricsAppDraft(preset.template);
                        setLyricsAppInvalid(false);
                        onSaveLyricsAppUrl(preset.template);
                      }}
                      className={`px-2 py-1 rounded-lg border font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
                        lyricsAppUrl === preset.template
                          ? 'border-[var(--signal)] text-[var(--signal)] bg-[var(--signal)]/10'
                          : 'border-black/15 dark:border-white/15 text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>

                {lyricsAppInvalid && (
                  <p
                    id={lyricsAppErrorId}
                    role="alert"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--error)]"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {t.settings.lyricsAppInvalid}
                  </p>
                )}
              </div>
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="divide-y divide-black/10 dark:divide-white/10">
              {/* Auto-Gain Toggle */}
              <div className="py-3.5 first:pt-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold flex items-center gap-2">
                    <span>{t.eq.autoGain}</span>
                    {autoGain && (
                      <span className="font-mono text-[11px] text-[var(--signal)] tabular-nums">
                        {trimLabel} · {perceivedLufs.toFixed(1)} LUFS
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.settings.autoGainDesc}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoGain}
                  aria-label={t.deck.autoGainAria}
                  onClick={onToggleAutoGain}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                    autoGain ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                      autoGain
                        ? dir === 'rtl'
                          ? '-translate-x-5'
                          : 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Crossfade Duration */}
              <div className="py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor={crossfadeId}
                    className="flex items-center gap-2 text-xs font-semibold cursor-pointer"
                  >
                    <AudioLines
                      className={`w-3.5 h-3.5 shrink-0 ${
                        crossfadeDuration > 0
                          ? 'text-[var(--signal)]'
                          : 'text-neutral-400 dark:text-neutral-500'
                      }`}
                    />
                    <span>{t.eq.crossfade}</span>
                    <span className="text-[11px] font-normal text-neutral-500 dark:text-neutral-400">
                      {t.eq.crossfadeDesc}
                    </span>
                  </label>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                      crossfadeDuration > 0
                        ? 'text-[var(--signal)]'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    {crossfadeDuration === 0
                      ? t.eq.crossfadeOff
                      : `${crossfadeDuration.toFixed(1)} s`}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 min-h-[32px]">
                  <span className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums shrink-0">
                    0s
                  </span>
                  <div className="relative flex-1 h-7 flex items-center rounded-full focus-within:ring-2 focus-within:ring-[var(--signal)]">
                    <div className="w-full h-1.5 rounded-full bg-[#D5D9E2] dark:bg-[#15171D] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--signal)] transition-[width] duration-75"
                        style={{ width: `${crossfadePct}%` }}
                      />
                    </div>
                    <input
                      id={crossfadeId}
                      type="range"
                      min={0}
                      max={10}
                      step={0.5}
                      value={crossfadeDuration}
                      aria-label={t.eq.crossfadeAria}
                      aria-valuetext={
                        crossfadeDuration === 0
                          ? t.eq.crossfadeOff
                          : t.eq.crossfadeSec.replace('{s}', crossfadeDuration.toFixed(1))
                      }
                      onChange={(e) => onChangeCrossfadeDuration(Number(e.target.value))}
                      className="hifi-slider absolute inset-0 w-full h-full m-0"
                    />
                  </div>
                  <span className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums shrink-0">
                    10s
                  </span>
                </div>
              </div>

              {/* Sleep timer: deadline in minutes, or the end of the music. */}
              <div className="py-3.5 space-y-2 border-t border-black/10 dark:border-white/10">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Moon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        sleepTimer === 'off'
                          ? 'text-neutral-400 dark:text-neutral-500'
                          : 'text-[var(--signal)]'
                      }`}
                    />
                    <span>{t.eq.sleepTimerTitle}</span>
                  </div>
                  <span
                    role="status"
                    className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                      sleepTimer === 'off'
                        ? 'text-neutral-500 dark:text-neutral-400'
                        : 'text-[var(--signal)]'
                    }`}
                  >
                    {sleepTimer === 'off'
                      ? t.eq.sleepTimerOff
                      : sleepTimerRemainingMs !== null
                        ? formatSleepRemaining(sleepTimerRemainingMs)
                        : sleepTimer === 'track'
                          ? t.eq.sleepTimerTrack
                          : t.eq.sleepTimerAlbum}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {SLEEP_TIMER_CHOICES.map((choice) => {
                    const selected = sleepTimer === choice;
                    const label =
                      choice === 'off'
                        ? t.eq.sleepTimerOff
                        : choice === 'track'
                          ? t.eq.sleepTimerTrack
                          : choice === 'album'
                            ? t.eq.sleepTimerAlbum
                            : `${choice} min`;
                    return (
                      <button
                        key={choice}
                        type="button"
                        onClick={() => onSelectSleepTimer(choice)}
                        aria-pressed={selected}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer min-h-[32px] whitespace-nowrap border ${
                          selected
                            ? 'bg-[var(--signal)] border-[var(--signal)] text-[var(--signal-ink)] shadow-[0_0_12px_rgba(var(--signal-rgb),0.45)]'
                            : 'bg-white dark:bg-[#111318] border-black/15 dark:border-white/15 text-neutral-600 dark:text-neutral-300 hover:border-[var(--signal)]/60'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {sleepTimer !== 'off' && sleepTimerRemainingMs !== null && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    {t.eq.sleepTimerRemaining.replace(
                      '{time}',
                      formatSleepRemaining(sleepTimerRemainingMs)
                    )}
                  </p>
                )}
              </div>

              {/* Output device */}
              <div className="py-3.5 space-y-2">
                <label htmlFor={outputSelectId} className="flex items-center gap-2 text-xs font-semibold">
                  <Speaker
                    className={`w-3.5 h-3.5 shrink-0 ${
                      outputSupported ? 'text-[var(--signal)]' : 'text-neutral-400 dark:text-neutral-500'
                    }`}
                  />
                  <span>{t.settings.outputLabel}</span>
                  <span className="text-[11px] font-normal text-neutral-500 dark:text-neutral-400">
                    {t.settings.outputDesc}
                  </span>
                </label>

                {outputSupported ? (
                  <div className="flex items-center gap-2">
                    <select
                      id={outputSelectId}
                      value={outputDeviceId ?? ''}
                      onChange={(e) => onSelectOutputDevice(e.target.value)}
                      className="h-9 px-3 min-w-0 flex-1 truncate rounded-lg bg-white dark:bg-[#23262F] text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] border border-black/10 dark:border-white/12 focus:outline-none focus:ring-1 focus:ring-[var(--signal)] cursor-pointer"
                    >
                      <option value="">{t.settings.outputDefault}</option>
                      {outputDevices.map((device, index) => (
                        <option key={device.deviceId || `output-${index}`} value={device.deviceId}>
                          {device.label || `#${index + 1}`}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={onRefreshOutputDevices}
                      title={t.settings.outputRefresh}
                      aria-label={t.settings.outputRefresh}
                      className="inline-flex items-center justify-center w-9 h-9 shrink-0 rounded-lg border border-black/10 dark:border-white/12 text-neutral-500 dark:text-neutral-400 hover:text-[var(--signal)] transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {t.settings.outputUnsupported}
                  </p>
                )}

                {outputSupported && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {outputError ? t.settings.outputError : t.settings.outputPermission}
                  </p>
                )}
              </div>

              <BudsCard buds={buds} />

              {/* Gain Stage */}
              <div className="py-3.5 space-y-2">
                <div className="text-xs font-semibold">{t.settings.gainStageLabel}</div>
                <div className="grid grid-cols-3 gap-1.5 p-1 chamfer-slot bg-[#E2E5EC] dark:bg-[#23262F]">
                  {(['LOW', 'HIGH', 'TURBO'] as GainMode[]).map((mode) => {
                    const active = gainMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onSelectGainMode(mode)}
                        aria-pressed={active}
                        className={`py-2 rounded-lg font-mono text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--signal)] ${
                          active
                            ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] shadow-sm'
                            : 'text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        {mode}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* DSP Profile */}
              <div className="py-3.5 last:pb-0 space-y-2">
                <div className="text-xs font-semibold">{t.settings.dspModeLabel}</div>
                <div className="grid grid-cols-3 gap-1.5 p-1 chamfer-slot bg-[#E2E5EC] dark:bg-[#23262F]">
                  {(
                    [
                      { id: 'standard' as const, label: t.deck.dspStandard },
                      { id: 'warmth' as const, label: t.deck.dspWarmth },
                      { id: 'direct' as const, label: t.deck.dspDirect },
                    ] as const
                  ).map((profile) => {
                    const active = activeDspProfile === profile.id;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        onClick={() => onSelectDspProfile(profile.id)}
                        aria-pressed={active}
                        className={`py-2 rounded-lg font-mono text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--signal)] ${
                          active
                            ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] shadow-sm'
                            : 'text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white'
                        }`}
                      >
                        {profile.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'library' && (
            <div className="space-y-4">
              {/* Header & Summary */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-black/10 dark:border-white/10">
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{t.settings.libraryTitle}</div>
                  <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5">
                    {t.settings.librarySummary
                      .replace('{tracks}', String(localTracksCount))
                      .replace('{folders}', String(libraryFolders.length))}
                  </div>
                </div>

                {libraryFolders.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={onScanAllFolders}
                      disabled={isScanningLibrary}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E2E5EC] dark:bg-[#23262F] hover:bg-[#D5D9E2] dark:hover:bg-[#2E323E] disabled:opacity-60 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FolderSearch
                        className={`w-3.5 h-3.5 text-[var(--signal)] ${
                          isScanningLibrary ? 'animate-pulse' : ''
                        }`}
                      />
                      <span>
                        {safScanProgress
                          ? safScanProgress.total > 0
                            ? `${safScanProgress.done}/${safScanProgress.total}`
                            : `${safScanProgress.done}`
                          : isScanningLibrary
                            ? t.settings.scanning
                            : t.settings.scanAllBtn}
                      </span>
                    </button>

                    {onBackfillTrackNumbers && (
                      <button
                        type="button"
                        onClick={onBackfillTrackNumbers}
                        disabled={isScanningLibrary || isBackfillingTrackNumbers}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E2E5EC] dark:bg-[#23262F] hover:bg-[#D5D9E2] dark:hover:bg-[#2E323E] disabled:opacity-60 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <ListMusic
                          className={`w-3.5 h-3.5 text-[var(--signal)] ${
                            isBackfillingTrackNumbers ? 'animate-pulse' : ''
                          }`}
                        />
                        <span>{t.settings.backfillNumbersBtn}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(trackNumberBackfillProgress || trackNumberBackfillSummary) && (
                <p
                  aria-live="polite"
                  className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums"
                >
                  {trackNumberBackfillProgress
                    ? `${t.settings.backfillNumbersBtn} · ${trackNumberBackfillProgress.done}/${trackNumberBackfillProgress.total}`
                    : t.settings.backfillNumbersSummary
                        .replace('{scanned}', String(trackNumberBackfillSummary?.scanned ?? 0))
                        .replace('{written}', String(trackNumberBackfillSummary?.updated ?? 0))
                        .replace('{none}', String(trackNumberBackfillSummary?.none ?? 0))
                        .replace('{unreadable}', String(trackNumberBackfillSummary?.unreadable ?? 0))}
                </p>
              )}

              {/* Primary Add Folder + Import Files Actions */}
              <div className="space-y-2">
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {FOLDER_PICKER_USABLE ? t.settings.addFolderDesc : t.settings.addSongsDesc}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onAddLibraryFolder}
                    disabled={isScanningLibrary}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                  >
                    <FolderPlus className="w-4 h-4 shrink-0" />
                    <span>
                      {FOLDER_PICKER_USABLE ? t.settings.addFolderBtn : t.settings.addSongsBtn}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onTriggerImportFiles}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#090A0C] dark:bg-[#23262F] hover:bg-[#1E2128] dark:hover:bg-[#2E323E] text-white text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                  >
                    <FileAudio className="w-4 h-4 text-[var(--signal)] shrink-0" />
                    <span>{t.settings.importFilesBtn}</span>
                  </button>
                </div>
              </div>

              {/* Library upkeep, off the track list: the storage caption, the
                  relink prompt and the three batch cleanups used to sit over
                  the rows, and they cost the list more height than anything
                  else on that surface. */}
              <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-2">
                {libraryHealth.storage && healthPressure && (
                  <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate font-mono tabular-nums">
                      {t.lib.healthStorage
                        .replace('{pct}', String(Math.round(healthPressure.ratio * 100)))
                        .replace('{used}', formatBytes(libraryHealth.storage.usage))
                        .replace('{quota}', formatBytes(libraryHealth.storage.quota))}
                    </span>
                    {healthPressure.level !== 'ok' && (
                      <span
                        className={
                          healthPressure.level === 'critical'
                            ? 'shrink-0 font-semibold text-[var(--error)]'
                            : 'shrink-0 font-semibold text-[var(--warn)]'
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
                      className="ml-auto shrink-0 p-1 -m-1 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {libraryHealth.writeFailures > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--error)]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {t.lib.healthWriteFailures.replace('{n}', String(libraryHealth.writeFailures))}
                  </div>
                )}

                {libraryHealth.estimatedDurations > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--warn)]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {t.lib.healthEstimatedDuration.replace(
                      '{n}',
                      String(libraryHealth.estimatedDurations)
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {/* One button for both cases: no source pending means the
                      permission was lost and has to be re-asked, sources that
                      came back have to be reconnected. */}
                  {(pendingSourceCount > 0 || libraryPermissionPending) && (
                    <button
                      type="button"
                      onClick={onRelinkSources}
                      title={
                        pendingSourceCount > 0 ? t.lib.reconnectAction : t.lib.permissionAction
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--warn)]/12 text-[var(--warn)] border border-[var(--warn)]/40 hover:bg-[var(--warn)]/20 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
                    >
                      <FolderSearch className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {pendingSourceCount > 0
                          ? t.lib.reconnectTitle.replace('{n}', String(pendingSourceCount))
                          : t.lib.permissionTitle}
                      </span>
                    </button>
                  )}

                  {missingTrackCount > 0 &&
                    (confirmingMissingRemoval ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onRemoveMissingTracks();
                            setConfirmingMissingRemoval(false);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--error-solid)] hover:opacity-90 text-white text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{t.lib.confirm}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingMissingRemoval(false)}
                          className="px-3 py-2 rounded-xl bg-white dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 border border-black/15 dark:border-white/15 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
                        >
                          {t.lib.cancel}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingMissingRemoval(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--error)]/10 text-[var(--error)] border border-[var(--error)]/40 hover:bg-[var(--error)]/20 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {t.lib.missingRemoveAction.replace(
                            '{n}',
                            String(missingTrackCount)
                          )}
                        </span>
                      </button>
                    ))}

                  {missingCoversCount > 0 && (
                    <button
                      type="button"
                      onClick={onDownloadAllMissingCovers}
                      disabled={isBatchDownloadingCovers}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0"
                    >
                      <CloudDownload className="w-3.5 h-3.5 shrink-0" />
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
                      <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--signal)]" />
                      <span>
                        {isBatchDownloadingLyrics
                          ? t.lib.downloading
                          : `${t.lib.completeLyrics} (${missingLyricsCount})`}
                      </span>
                    </button>
                  )}
                </div>

                {bulkRefreshPendingCount > 0 && (
                  <div className="rounded-xl border border-[var(--warn)]/40 bg-[var(--warn)]/10 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--warn)]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {t.lib.bulkRefreshTitle.replace(
                        '{n}',
                        String(bulkRefreshPendingCount)
                      )}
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
              </div>

              {/* Library backup: the library is this browser's IndexedDB, so a
                  JSON file is the only thing that survives clearing storage. */}
              <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-2">
                <div className="text-xs font-semibold">{t.settings.backupTitle}</div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  {t.settings.backupDesc}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onExportLibraryBackup}
                    disabled={libraryBackupBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#090A0C] dark:bg-[#23262F] hover:bg-[#1E2128] dark:hover:bg-[#2E323E] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer min-h-[38px] whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--signal)] shrink-0" />
                    <span>{t.settings.backupExport}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => backupInputRef.current?.click()}
                    disabled={libraryBackupBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#111318] border border-black/15 dark:border-white/15 hover:border-[var(--signal)]/60 disabled:opacity-60 text-xs font-semibold transition-colors cursor-pointer min-h-[38px] whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--signal)] shrink-0" />
                    <span>{t.settings.backupImport}</span>
                  </button>
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      // The same file must be importable twice: clearing the
                      // value lets the input fire again.
                      e.target.value = '';
                      if (file) onImportLibraryBackup(file);
                    }}
                  />
                </div>

                {pendingLibraryRestore && (
                  <div
                    role="group"
                    aria-live="polite"
                    className="rounded-xl border border-[var(--signal)]/50 bg-[var(--signal)]/5 p-2.5 space-y-1.5"
                  >
                    <div className="text-[11px] font-semibold">
                      {t.settings.backupConfirmTitle}
                    </div>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      {pendingLibraryRestore.empty
                        ? t.settings.backupConfirmEmpty
                        : t.settings.backupConfirmBody
                            .replace(
                              '{tracks}',
                              String(
                                pendingLibraryRestore.tracksUpdated +
                                  pendingLibraryRestore.tracksAdded
                              )
                            )
                            .replace(
                              '{playlists}',
                              String(
                                pendingLibraryRestore.playlistsAdded +
                                  pendingLibraryRestore.playlistsMerged
                              )
                            )
                            .replace('{settings}', String(pendingLibraryRestore.settings))}
                    </p>
                    {pendingLibraryRestore.playlistsRenamed.length > 0 && (
                      <p className="text-[11px] text-[var(--warn)] leading-relaxed">
                        {t.settings.backupConfirmRenames.replace(
                          '{list}',
                          pendingLibraryRestore.playlistsRenamed
                            .map((rename) => `${rename.from} → ${rename.to}`)
                            .join(', ')
                        )}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={onConfirmLibraryRestore}
                        disabled={libraryBackupBusy || pendingLibraryRestore.empty}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-50 text-[var(--signal-ink)] text-[11px] font-semibold transition-colors cursor-pointer min-h-[32px] whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>{t.settings.backupConfirmApply}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onCancelLibraryRestore}
                        className="px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[11px] font-semibold transition-colors cursor-pointer min-h-[32px]"
                      >
                        {t.settings.archiveCancel}
                      </button>
                    </div>
                  </div>
                )}

                {libraryBackupStatus.kind === 'exported' && (
                  <p
                    role="status"
                    className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed break-all"
                  >
                    {t.settings.backupExportSaved.replace(
                      '{path}',
                      libraryBackupStatus.location
                    )}
                  </p>
                )}
                {libraryBackupStatus.kind === 'exportFailed' && (
                  <p
                    role="alert"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--error)]"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {libraryBackupStatus.reason === 'write'
                      ? t.settings.backupExportFailedWrite
                      : t.settings.backupExportFailed}
                  </p>
                )}
                {libraryBackupStatus.kind === 'restored' && (
                  <p
                    role="status"
                    className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed"
                  >
                    {t.settings.backupDone
                      .replace('{tracks}', String(libraryBackupStatus.tracks))
                      .replace('{playlists}', String(libraryBackupStatus.playlists))
                      .replace('{skipped}', String(libraryBackupStatus.skipped))}
                    {libraryBackupStatus.settings > 0
                      ? ` ${t.settings.backupSettingsNote}`
                      : ''}
                  </p>
                )}
                {libraryBackupStatus.kind === 'error' && (
                  <p
                    role="alert"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--error)]"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {t.settings.backupError}
                  </p>
                )}
              </div>

              {/* Configured Folders & Routes List */}
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  {t.settings.configuredSources}
                </div>

                {libraryFolders.length === 0 ? (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 py-2 leading-relaxed">
                    {t.settings.noSourcesYet}
                  </p>
                ) : (
                  <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
                    {libraryFolders.map((folder) => {
                      const kindLabel =
                        folder.kind === 'handle'
                          ? t.settings.sourceKindHandle
                          : folder.kind === 'directory'
                            ? t.settings.sourceKindDirectory
                            : t.settings.sourceKindPath;
                      let scannedText = t.settings.neverScanned;
                      if (folder.lastScannedAt) {
                        try {
                          scannedText = new Intl.DateTimeFormat(lang, {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          }).format(new Date(folder.lastScannedAt));
                        } catch {
                          scannedText = new Date(folder.lastScannedAt).toLocaleString();
                        }
                      }

                      return (
                        <div key={folder.id} className="py-2.5">
                          <div className="flex items-center justify-between gap-2.5">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <Folder className="w-4 h-4 text-[var(--signal)] mt-0.5 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold truncate">
                                {folder.pathLabel || folder.name}
                              </div>
                              <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5 truncate">
                                {kindLabel} ·{' '}
                                {t.settings.tracksCountLabel.replace(
                                  '{n}',
                                  String(folder.trackCount)
                                )}{' '}
                                · {t.settings.lastScanLabel}: {scannedText}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onRescanFolder(folder.id)}
                              disabled={isScanningLibrary}
                              title={
                                folder.kind === 'handle'
                                  ? t.settings.rescanFolder
                                  : t.settings.linkFolderFiles
                              }
                              aria-label={
                                folder.kind === 'handle'
                                  ? t.settings.rescanFolder
                                  : t.settings.linkFolderFiles
                              }
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-[var(--signal)]/15 hover:text-[var(--signal)] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${isScanningLibrary ? 'animate-spin' : ''}`}
                              />
                              <span className="hidden">
                                {folder.kind === 'handle'
                                  ? t.settings.rescanFolder
                                  : t.settings.linkFolderFiles}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setConfirmingFolderRemovalId(folder.id)}
                              title={t.settings.removeFolder}
                              aria-label={t.settings.removeFolder}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-[var(--error)] hover:bg-[var(--error)]/10 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          </div>

                          {confirmingFolderRemovalId === folder.id && (
                            <div className="mt-2 ml-6 flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 mr-1">
                                {t.settings.removeFolderQuestion.replace(
                                  '{n}',
                                  String(folder.trackCount)
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmingFolderRemovalId(null);
                                  onRemoveLibraryFolder(folder.id, { removeTracks: true });
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--error)]/10 text-[var(--error)] border border-[var(--error)]/40 hover:bg-[var(--error)]/20 text-[11px] font-semibold transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                {t.settings.removeFolderWithTracks}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmingFolderRemovalId(null);
                                  onRemoveLibraryFolder(folder.id);
                                }}
                                className="px-2 py-1 rounded-lg bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-[11px] font-semibold transition-colors cursor-pointer"
                              >
                                {t.settings.removeFolderKeepTracks}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmingFolderRemovalId(null)}
                                title={t.settings.removeFolderCancel}
                                aria-label={t.settings.removeFolderCancel}
                                className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Scanning & Metadata Behavior Toggles */}
              <div className="divide-y divide-black/10 dark:divide-white/10 pt-1">
                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.settings.includeSubfolders}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {t.settings.includeSubfoldersDesc}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeSubfolders}
                    aria-label={t.settings.includeSubfolders}
                    onClick={onToggleIncludeSubfolders}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                      includeSubfolders ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                        includeSubfolders
                          ? dir === 'rtl'
                            ? '-translate-x-5'
                            : 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.settings.autoScanLabel}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {t.settings.autoScanDesc}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoScanFolders}
                    aria-label={t.settings.autoScanLabel}
                    onClick={onToggleAutoScanFolders}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                      autoScanFolders ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                        autoScanFolders
                          ? dir === 'rtl'
                            ? '-translate-x-5'
                            : 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="py-3 pb-0 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.settings.autoMetaLabel}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {t.settings.autoMetaDesc}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoFetchMetadata}
                    aria-label={t.settings.autoMetaLabel}
                    onClick={onToggleAutoFetchMetadata}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                      autoFetchMetadata ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                        autoFetchMetadata
                          ? dir === 'rtl'
                            ? '-translate-x-5'
                            : 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'about' && (
            <div>
              {/* Immutable Metadata Rows */}
              <div className="divide-y divide-black/10 dark:divide-white/10 text-sm">
                <div className="pb-3 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                    {APP_NAME}
                  </span>
                  <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
                    {TARGET_PLATFORMS_LABEL}
                  </span>
                </div>

                {/* Author Name (Strictly read-only / non-editable) */}
                <div className="py-3.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                    {t.about.authorLabel}
                  </span>
                  <span className="font-semibold text-right select-text">{AUTHOR_NAME}</span>
                </div>

                {/* Creation Date */}
                <div className="py-3.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                    {t.about.createdDateLabel}
                  </span>
                  <span className="font-medium text-right tabular-nums">
                    {formattedCreatedDate}
                    <span className="font-mono text-xs text-neutral-400 ml-1.5">
                      ({APP_CREATED_DATE})
                    </span>
                  </span>
                </div>

                {/* Current Version */}
                <div className="py-3.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 shrink-0">
                    {t.about.versionLabel}
                  </span>
                  <span className="font-mono font-bold text-[var(--signal)] tabular-nums">
                    v{APP_VERSION}
                  </span>
                </div>
              </div>

              {/* Updates Section (Auto + Manual Check) */}
              <div className="mt-2 pt-4 border-t border-black/10 dark:border-white/10 space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-sm font-bold uppercase tracking-wider">
                    {t.about.updatesTitle}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowFeedConfig((prev) => !prev)}
                    className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 hover:text-[var(--signal)] transition-colors cursor-pointer"
                  >
                    {t.about.feedUrlLabel}
                  </button>
                </div>

                {/* Auto-check toggle */}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{t.about.autoCheckLabel}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {t.about.autoCheckDesc}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoCheckEnabled}
                    aria-label={t.about.autoCheckLabel}
                    onClick={onToggleAutoCheck}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-[var(--signal)] ${
                      autoCheckEnabled ? 'bg-[var(--signal)]' : 'bg-neutral-300 dark:bg-neutral-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-md bg-white shadow transition-transform ${
                        autoCheckEnabled
                          ? dir === 'rtl'
                            ? '-translate-x-5'
                            : 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Optional Manifest URL Config */}
                {showFeedConfig && (
                  <form onSubmit={handleFeedSubmit} className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={feedDraft}
                        onChange={(e) => setFeedDraft(e.target.value)}
                        placeholder={DEFAULT_UPDATE_FEED_URL}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111318] border border-black/15 dark:border-white/15 font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-[var(--signal)]"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1.5 rounded-lg bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {t.about.saveFeed}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFeedDraft(DEFAULT_UPDATE_FEED_URL);
                          onSaveUpdateFeedUrl(DEFAULT_UPDATE_FEED_URL);
                        }}
                        title={t.about.resetFeed}
                        aria-label={t.about.resetFeed}
                        className="p-1.5 rounded-lg bg-black/5 dark:bg-white/10 text-neutral-500 hover:text-[var(--signal)] cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </form>
                )}

                {/* Status Summary + Manual Check Button */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold">
                      {updateStatus === 'checking' && t.about.checking}
                      {updateStatus === 'up-to-date' && (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {t.about.upToDate} (v{updateResult?.latestVersion ?? APP_VERSION})
                        </span>
                      )}
                      {updateStatus === 'available' && (
                        <span className="text-[var(--signal)]">
                          {t.about.updateAvailable}: v{updateResult?.latestVersion}
                        </span>
                      )}
                      {updateStatus === 'error' && (
                        <span className="inline-flex items-center gap-1 text-[var(--error)]">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {t.about.checkError}
                          {updateResult?.errorMessage ? ` (${updateResult.errorMessage})` : ''}
                        </span>
                      )}
                      {updateStatus === 'idle' && (
                        <span className="text-neutral-500 dark:text-neutral-400">
                          {t.about.neverChecked}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono tabular-nums mt-0.5">
                      {t.about.lastChecked}: {formattedLastChecked}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onCheckUpdatesNow}
                    disabled={updateStatus === 'checking'}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#090A0C] dark:bg-[var(--signal)] hover:bg-[#1E2128] dark:hover:bg-[#E04300] disabled:opacity-60 text-white dark:text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--signal)]"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${updateStatus === 'checking' ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {updateStatus === 'checking' ? t.about.checking : t.about.checkNow}
                    </span>
                  </button>
                </div>

                {/* Release Notes & Apply CTA when newer version is detected */}
                {updateStatus === 'available' && updateResult && (
                  <div className="pt-2 space-y-2 border-t border-black/8 dark:border-white/8">
                    {updateResult.notes && (
                      <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                        {updateResult.notes}
                      </p>
                    )}
                    {/* The APK is replaced by its installer, not by reloading
                        the page, so the native shells get the release page and
                        the hash to check the file against. */}
                    {updateResult.downloadUrl && isNativeShell() ? (
                      <>
                        {updateResult.sha256 && (
                          <p className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 break-all">
                            sha256 {updateResult.sha256}
                          </p>
                        )}
                        <a
                          href={updateResult.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(event) => {
                            // A tab cannot open inside the WebView: Capacitor
                            // takes the navigation and hands it to the system.
                            event.preventDefault();
                            openExternalUrl(updateResult.downloadUrl as string);
                          }}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[42px]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>{t.about.downloadUpdate}</span>
                        </a>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={handleReloadToApply}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer min-h-[42px]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t.about.reloadToApply}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
