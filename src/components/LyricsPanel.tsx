import React, { useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  ChevronDown,
  CloudDownload,
  Disc3,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Track } from '../types/audio';
import { useI18n } from '../context/LanguageContext';
import { parseLrcLyrics, stripLrcTimestamps } from '../utils/audioMetadata';
import { useLyricsFollow } from '../hooks/useLyricsFollow';
import { AmbientGlow } from './AmbientGlow';
import { AutoScrollText } from './AutoScrollText';

interface LyricsPanelProps {
  track: Track;
  currentTime: number;
  isPlaying: boolean;
  lyricsLoading: boolean;
  lyricsError: string | null;
  coverLoading: boolean;
  onSeek: (seconds: number) => void;
  onSearchLyrics: (artist: string, title: string) => void;
  onDownloadCover: () => void;
}

export const LyricsPanel: React.FC<LyricsPanelProps> = ({
  track,
  currentTime,
  isPlaying,
  lyricsLoading,
  lyricsError,
  coverLoading,
  onSeek,
  onSearchLyrics,
  onDownloadCover,
}) => {
  const { t } = useI18n();
  const shouldReduceMotion = useReducedMotion();
  const [queryArtist, setQueryArtist] = useState(
    track.artist === 'ARCHIVO LOCAL' ? '' : track.artist
  );
  const [queryTitle, setQueryTitle] = useState(track.title);

  useEffect(() => {
    setQueryArtist(track.artist === 'ARCHIVO LOCAL' ? '' : track.artist);
    setQueryTitle(track.title);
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

  // Same follow as the OLED reader: it scrolls this list only, and releases as
  // soon as the reader scrolls by hand.
  const {
    listProps: lyricsListProps,
    activeRef: activeLineRef,
    following: lyricsFollowing,
    resume: resumeLyricsFollow,
  } = useLyricsFollow({
    activeIndex: activeLineIndex,
    isPlaying,
    reducedMotion: Boolean(shouldReduceMotion),
    resetKey: track.id,
  });

  const plainText = useMemo(() => {
    if (track.lyrics) return track.lyrics;
    if (track.syncedLyrics) return stripLrcTimestamps(track.syncedLyrics);
    return '';
  }, [track.lyrics, track.syncedLyrics]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!queryTitle.trim() && !queryArtist.trim()) return;
    onSearchLyrics(queryArtist.trim(), queryTitle.trim());
  };

  return (
    <div className="flex flex-col h-full gap-4">
      {/* Header Row: Track Summary + Cover/Search Controls */}
      <div className="flex items-center justify-between gap-4 pb-3 border-b border-black/10 dark:border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-12 h-12 rounded-xl overflow-hidden bg-[#090A0C] border border-black/15 dark:border-white/15 shrink-0 flex items-center justify-center">
            {track.coverUrl ? (
              <img
                src={track.coverUrl}
                alt={`Carátula de ${track.title}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <Disc3 className="w-6 h-6 text-[var(--signal)]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold uppercase tracking-wide text-[#111317] dark:text-[#F3F4F6]">
              <AutoScrollText text={track.title} className="w-full" />
            </h2>
            <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 min-w-0">
              <AutoScrollText
                text={`${track.artist} · ${track.album}`}
                className="min-w-0"
              />
              <span aria-hidden="true" className="shrink-0">
                ·
              </span>
              {track.lyricsSource === 'offline' ? (
                <span className="inline-flex items-center gap-1 text-[#111317] dark:text-neutral-200 font-medium shrink-0">
                  <WifiOff className="w-3 h-3 text-[var(--signal)]" />
                  {t.lyrics.offline}
                </span>
              ) : track.lyricsSource === 'online' ? (
                <span className="inline-flex items-center gap-1 text-[#111317] dark:text-neutral-200 font-medium shrink-0">
                  <Wifi className="w-3 h-3 text-[var(--signal)]" />
                  {t.lyrics.online} {syncedLines.length > 0 ? `· ${t.lyrics.synced}` : ''}
                </span>
              ) : (
                <span className="shrink-0">{t.lyrics.autoSearch}</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!track.coverUrl && (
            <button
              type="button"
              onClick={onDownloadCover}
              disabled={coverLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#090A0C] dark:bg-[#272B35] hover:bg-[#1E2128] dark:hover:bg-[#333845] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
            >
              {coverLoading ? (
                <Loader2 className="w-3.5 h-3.5 text-[var(--signal)] animate-spin" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5 text-[var(--signal)]" />
              )}
              <span>{coverLoading ? t.lyrics.downloading : t.lyrics.downloadCover}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onSearchLyrics(queryArtist.trim(), queryTitle.trim())}
            disabled={lyricsLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#23262F] hover:bg-[#E7E9EF] dark:hover:bg-[#2D313D] border border-black/10 dark:border-white/10 disabled:opacity-60 text-[#111317] dark:text-white text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[var(--signal)] ${lyricsLoading ? 'animate-spin' : ''}`} />
            <span>{t.lyrics.searchOnline}</span>
          </button>
        </div>
      </div>

      {/* Inline Manual Query Form (for renaming/matching uploaded files) */}
      <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
        <input
          type="text"
          value={queryArtist}
          onChange={(e) => setQueryArtist(e.target.value)}
          placeholder={t.lyrics.artistPlaceholder}
          aria-label={t.oled.artist}
          className="px-3 py-2 rounded-xl bg-white dark:bg-[#23262F] border border-black/10 dark:border-white/10 text-xs text-[#111317] dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-[var(--signal)]"
        />
        <input
          type="text"
          value={queryTitle}
          onChange={(e) => setQueryTitle(e.target.value)}
          placeholder={t.lyrics.titlePlaceholder}
          aria-label={t.oled.songTitle}
          className="px-3 py-2 rounded-xl bg-white dark:bg-[#23262F] border border-black/10 dark:border-white/10 text-xs text-[#111317] dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-[var(--signal)]"
        />
        <button
          type="submit"
          disabled={lyricsLoading}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--signal)] hover:bg-[#E04300] disabled:opacity-60 text-[var(--signal-ink)] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap min-h-[38px]"
        >
          <Search className="w-3.5 h-3.5" />
          <span>{t.lyrics.searchBtn}</span>
        </button>
      </form>

      {/* Recessed OLED Lyrics Reading Chamber */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <AmbientGlow
          active={isPlaying && (syncedLines.length > 0 || Boolean(plainText))}
          pulse
          intensity="subtle"
          className="rounded-2xl"
        />
        <div
          {...lyricsListProps}
          className="relative z-10 flex-1 min-h-0 rounded-2xl bg-[#090A0C] text-white border border-white/10 shadow-[inset_0_8px_24px_rgba(0,0,0,0.8)] p-5 overflow-y-auto hw-scroll"
        >
          {lyricsLoading ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-3 text-neutral-400">
              <Loader2 className="w-7 h-7 text-[var(--signal)] animate-spin" />
              <div className="text-sm font-medium text-white">{t.lyrics.searchingTitle}</div>
              <div className="font-mono text-xs text-neutral-500">
                {t.lyrics.searchingSub}
              </div>
            </div>
          ) : syncedLines.length > 0 ? (
            <div className="space-y-1.5">
              {syncedLines.map((line, idx) => {
                const isActive = idx === activeLineIndex;
                return (
                  <button
                    key={`${line.time}-${idx}`}
                    ref={isActive ? activeLineRef : undefined}
                    type="button"
                    onClick={() => onSeek(line.time)}
                    className={`relative overflow-hidden w-full text-left px-3 py-2 rounded-xl transition-all cursor-pointer flex items-baseline gap-3 ${
                      isActive
                        ? 'bg-[var(--signal)]/15 text-white font-semibold'
                        : idx < activeLineIndex
                          ? 'text-neutral-400 hover:text-neutral-200 hover:bg-white/5'
                          : 'text-neutral-500 hover:text-neutral-200 hover:bg-white/5'
                    }`}
                  >
                    <AmbientGlow
                      active={isActive}
                      pulse={isActive && isPlaying}
                      intensity="subtle"
                      as="span"
                      className="inset-0 rounded-xl"
                    />
                    <span
                      className={`relative z-10 font-mono text-[10px] tabular-nums shrink-0 ${
                        isActive ? 'text-[var(--signal)]' : 'text-neutral-600'
                      }`}
                    >
                      {`${String(Math.floor(line.time / 60)).padStart(2, '0')}:${String(
                        Math.floor(line.time % 60)
                      ).padStart(2, '0')}`}
                    </span>
                    <span className="relative z-10 text-sm sm:text-base leading-relaxed">
                      {line.text}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : plainText ? (
            <div className="whitespace-pre-line text-sm sm:text-base leading-relaxed text-neutral-200 max-w-2xl">
              {plainText}
            </div>
          ) : (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-2.5 px-4">
              <FileText className="w-8 h-8 text-neutral-600" />
              <div className="text-sm font-semibold text-neutral-200">
                {lyricsError || t.lyrics.unavailable}
              </div>
              <p className="text-xs text-neutral-400 max-w-md">
                {t.lyrics.unavailableHint}
              </p>
            </div>
          )}
        </div>

        {!lyricsFollowing && syncedLines.length > 0 && (
          <button
            type="button"
            onClick={resumeLyricsFollow}
            className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0B0D12]/95 border border-[var(--signal)]/60 text-[10px] font-semibold tracking-wide text-[var(--signal)] shadow-[0_8px_20px_rgba(0,0,0,0.55)] hover:bg-[var(--signal)] hover:text-[var(--signal-ink)] transition-colors cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
            <span>{t.oled.followLive}</span>
          </button>
        )}
      </div>
    </div>
  );
};
