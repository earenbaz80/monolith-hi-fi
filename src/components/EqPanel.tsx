import React, { useId } from 'react';
import { AudioLines, RotateCcw } from 'lucide-react';
import { EQ_BANDS, EQ_PRESETS } from '../data/tracks';
import { useI18n } from '../context/LanguageContext';
import { AmbientGlow } from './AmbientGlow';

interface EqPanelProps {
  eqGains: number[];
  activePresetId: string;
  pureDirect: boolean;
  analogWarmth: boolean;
  autoGain: boolean;
  autoGainTrimDb: number;
  perceivedLufs: number;
  crossfadeDuration: number;
  onChangeBand: (index: number, db: number) => void;
  onSelectPreset: (presetId: string) => void;
  onTogglePureDirect: () => void;
  onToggleAnalogWarmth: () => void;
  onToggleAutoGain: () => void;
  onChangeCrossfadeDuration: (seconds: number) => void;
  onReset: () => void;
}

export const EqPanel: React.FC<EqPanelProps> = ({
  eqGains,
  activePresetId,
  pureDirect,
  analogWarmth,
  autoGain,
  autoGainTrimDb,
  perceivedLufs,
  crossfadeDuration,
  onChangeBand,
  onSelectPreset,
  onTogglePureDirect,
  onToggleAnalogWarmth,
  onToggleAutoGain,
  onChangeCrossfadeDuration,
  onReset,
}) => {
  const { t } = useI18n();
  const crossfadeId = useId();
  const crossfadePct = (crossfadeDuration / 10) * 100;
  // Compute smooth SVG path for frequency response curve
  const width = 400;
  const height = 84;
  const points = eqGains.map((db, idx) => {
    const x = (idx / (eqGains.length - 1)) * (width - 24) + 12;
    const norm = (12 - db) / 24; // +12dB top, -12dB bottom
    const y = norm * (height - 20) + 10;
    return { x, y };
  });

  const pathD = points.reduce((acc, pt, i) => {
    if (i === 0) return `M ${pt.x} ${pt.y}`;
    const prev = points[i - 1];
    const cx = (prev.x + pt.x) / 2;
    return `${acc} C ${cx} ${prev.y}, ${cx} ${pt.y}, ${pt.x} ${pt.y}`;
  }, '');

  const trimLabel = `${autoGainTrimDb >= 0 ? '+' : ''}${autoGainTrimDb.toFixed(1)} dB`;

  return (
    <div className="flex flex-col h-full">
      {/* Header & DSP Switches */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-black/10 dark:border-white/10">
        <div>
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-[#111317] dark:text-[#F3F4F6]">
            {t.eq.title}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
            {t.eq.subtitle}
            {autoGain
              ? ` · ${t.eq.autoGain} ${trimLabel} (${perceivedLufs.toFixed(1)} LUFS)`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <AmbientGlow
              active={autoGain}
              pulse={autoGain}
              intensity="subtle"
              className="rounded-xl"
            />
            <button
              type="button"
              onClick={onToggleAutoGain}
              aria-pressed={autoGain}
              className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap tabular-nums ${
                autoGain
                  ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)]'
                  : 'bg-[#E3E6EC] dark:bg-[#262A34] text-[#111317] dark:text-[#F3F4F6] hover:bg-[#D5D9E2] dark:hover:bg-[#323744]'
              }`}
            >
              {autoGain ? `${t.eq.autoGain}: ${trimLabel}` : t.eq.autoGain}
            </button>
          </div>

          <div className="relative">
            <AmbientGlow
              active={pureDirect}
              pulse={pureDirect}
              intensity="subtle"
              className="rounded-xl"
            />
            <button
              type="button"
              onClick={onTogglePureDirect}
              className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap ${
                pureDirect
                  ? 'bg-[var(--signal)] text-[var(--signal-ink)]'
                  : 'bg-[#E3E6EC] dark:bg-[#262A34] text-[#111317] dark:text-[#F3F4F6] hover:bg-[#D5D9E2] dark:hover:bg-[#323744]'
              }`}
            >
              {pureDirect ? t.eq.directOn : t.eq.direct}
            </button>
          </div>

          <div className="relative">
            <AmbientGlow
              active={analogWarmth && !pureDirect}
              pulse={analogWarmth && !pureDirect}
              intensity="subtle"
              className="rounded-xl"
            />
            <button
              type="button"
              onClick={onToggleAnalogWarmth}
              disabled={pureDirect}
              className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[36px] whitespace-nowrap disabled:opacity-40 ${
                analogWarmth && !pureDirect
                  ? 'bg-[#1C1E22] dark:bg-[var(--signal)]/20 dark:text-[var(--signal)] text-white'
                  : 'bg-[#E3E6EC] dark:bg-[#262A34] text-[#111317] dark:text-[#F3F4F6] hover:bg-[#D5D9E2] dark:hover:bg-[#323744]'
              }`}
            >
              {t.eq.warmth}
            </button>
          </div>

          <button
            type="button"
            onClick={onReset}
            aria-label={t.eq.resetAria}
            className="p-2 rounded-lg bg-[#E3E6EC] dark:bg-[#262A34] hover:bg-[#D5D9E2] dark:hover:bg-[#323744] text-[#111317] dark:text-[#F3F4F6] transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Presets Segmented Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto py-3 px-1 -mx-1 hw-scroll">
        {EQ_PRESETS.map((preset) => {
          const isActive = activePresetId === preset.id && !pureDirect;
          const localizedName =
            t.eq.presets[preset.id as keyof typeof t.eq.presets] ?? preset.name;
          return (
            <div key={preset.id} className="relative shrink-0">
              <AmbientGlow
                active={isActive}
                intensity="subtle"
                className="rounded-xl"
              />
              <button
                type="button"
                onClick={() => onSelectPreset(preset.id)}
                className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#090A0C] dark:bg-[var(--signal)] text-white dark:text-[var(--signal-ink)]'
                    : 'bg-white dark:bg-[#23262F] text-neutral-600 dark:text-neutral-300 hover:text-[#111317] dark:hover:text-white border border-black/10 dark:border-white/10'
                }`}
              >
                {localizedName}
              </button>
            </div>
          );
        })}
      </div>

      {/* OLED Frequency Curve Preview */}
      <div className="relative mb-4">
        <AmbientGlow
          active={!pureDirect}
          pulse={!pureDirect}
          intensity="medium"
          className="rounded-2xl"
        />
        <div className="relative z-10 bg-[#090A0C] rounded-xl p-3 overflow-hidden">
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-20 block">
            {/* 0 dB center reference */}
            <line
              x1="12"
              y1={height / 2}
              x2={width - 12}
              y2={height / 2}
              stroke="rgba(255,255,255,0.16)"
              strokeDasharray="3 3"
            />
            <path
              d={pathD}
              fill="none"
              style={{ stroke: pureDirect ? '#525866' : 'var(--signal)' }}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            {points.map((pt, i) => (
              <circle
                key={EQ_BANDS[i].freq}
                cx={pt.x}
                cy={pt.y}
                r="3.2"
                fill={pureDirect ? '#525866' : '#FFFFFF'}
                style={{ stroke: pureDirect ? '#090A0C' : 'var(--signal)' }}
                strokeWidth="1.5"
              />
            ))}
          </svg>
          {pureDirect && (
            <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
              <span className="font-mono text-xs uppercase tracking-widest text-[var(--signal)] font-semibold">
                {t.eq.bypassActive}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 10 Vertical Fader Sliders */}
      <div className="grid grid-cols-10 gap-1 sm:gap-2 flex-1 items-end pb-1">
        {EQ_BANDS.map((band, idx) => {
          const val = eqGains[idx];
          const pct = ((val + 12) / 24) * 100;
          return (
            <div key={band.freq} className="flex flex-col items-center h-full justify-between">
              <span className="font-mono text-[10px] font-medium text-neutral-600 dark:text-neutral-300 tabular-nums">
                {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
              </span>

              <div className="relative h-36 w-full flex items-center justify-center my-1.5 rounded-lg focus-within:ring-2 focus-within:ring-[var(--signal)]">
                {/* Track */}
                <div className="w-1.5 h-full rounded-full bg-[#D5D9E2] dark:bg-[#2A2E39] relative overflow-hidden">
                  <div
                    className={`absolute bottom-0 left-0 right-0 rounded-full transition-colors ${
                      pureDirect ? 'bg-neutral-400' : 'bg-[var(--signal)]'
                    }`}
                    style={{ height: `${pct}%` }}
                  />
                </div>
                <input
                  type="range"
                  aria-label={`${t.eq.bandAria} ${band.label} Hz`}
                  aria-orientation="vertical"
                  aria-valuetext={`${val > 0 ? '+' : ''}${val.toFixed(1)} dB`}
                  min={-12}
                  max={12}
                  step={0.5}
                  disabled={pureDirect}
                  value={val}
                  onChange={(e) => onChangeBand(idx, Number(e.target.value))}
                  className="absolute w-32 h-7 -rotate-90 opacity-0 cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              <span className="font-mono text-[10px] font-semibold text-[#111317] dark:text-neutral-200">
                {band.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Crossfade Duration Stage (0–10 s) */}
      <div className="relative mt-3 pt-3 border-t border-black/10 dark:border-white/10">
        <AmbientGlow
          active={crossfadeDuration > 0}
          intensity="subtle"
          className="-inset-x-1 top-2 bottom-0 rounded-2xl"
        />
        <div className="relative z-10 rounded-xl bg-white/75 dark:bg-[#23262F]/85 border border-black/10 dark:border-white/10 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-3 mb-1.5">
            <label
              htmlFor={crossfadeId}
              className="flex items-center gap-2 text-xs font-semibold text-[#111317] dark:text-[#F3F4F6] whitespace-nowrap cursor-pointer"
            >
              <AudioLines
                className={`w-3.5 h-3.5 shrink-0 ${
                  crossfadeDuration > 0
                    ? 'text-[var(--signal)]'
                    : 'text-neutral-400 dark:text-neutral-500'
                }`}
              />
              <span>{t.eq.crossfade}</span>
              <span className="text-[11px] font-normal text-neutral-500 dark:text-neutral-400 hidden sm:inline">
                {t.eq.crossfadeDesc}
              </span>
            </label>

            <span
              className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                crossfadeDuration > 0
                  ? 'text-[var(--signal-text)]'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              {crossfadeDuration === 0 ? t.eq.crossfadeOff : `${crossfadeDuration.toFixed(1)} s`}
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
      </div>
    </div>
  );
};
