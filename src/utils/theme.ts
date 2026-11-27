export type ThemeId = 'light' | 'dark' | 'phosphor' | 'amber';

export const THEME_IDS: readonly ThemeId[] = ['light', 'dark', 'phosphor', 'amber'];

export const THEME_STORAGE_KEY = 'monolith-theme';

/** True for the schemes that paint a dark shell (dark, phosphor, amber). */
export function isDarkTheme(theme: ThemeId): boolean {
  return theme !== 'light';
}

export function loadStoredTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'phosphor' || saved === 'amber') return saved;
  } catch {
    // storage can be unavailable (private mode); fall back to the light shell
  }
  return 'light';
}

let cachedTheme: string | null = null;
let cachedSignal = '#ff4d00';
let cachedSignalRgb = '255, 77, 0';

/**
 * Canvas cannot read CSS variables: `fillStyle = 'var(--signal)'` is invalid, so
 * the drawing code asks for the resolved value. The theme attribute is checked on
 * every call (cheap) and the computed style only when it actually changed, which
 * keeps the animation loops from forcing a style recalculation per frame.
 */
function refresh(): void {
  const theme = document.documentElement.dataset.theme ?? 'light';
  if (theme === cachedTheme) return;
  cachedTheme = theme;
  const styles = getComputedStyle(document.documentElement);
  cachedSignal = styles.getPropertyValue('--signal').trim() || '#ff4d00';
  cachedSignalRgb = styles.getPropertyValue('--signal-rgb').trim() || '255, 77, 0';
}

/** Accent colour of the active scheme, for canvas drawing. */
export function themeSignal(): string {
  refresh();
  return cachedSignal;
}

/** Accent colour with alpha, for canvas drawing. */
export function themeSignalAlpha(alpha: number): string {
  refresh();
  return `rgba(${cachedSignalRgb}, ${alpha})`;
}
