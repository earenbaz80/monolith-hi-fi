import type { Translations } from './types';
import {
  fallbackTranslations,
  getLoadedTranslations,
  LANGUAGE_STORAGE_KEY,
  loadTranslations,
  SUPPORTED_LANGUAGES,
} from './translations';
import type { LanguageCode } from './types';

export interface ErrorFallbackText {
  title: string;
  message: string;
  retry: string;
  reload: string;
  dir: 'ltr' | 'rtl';
  lang: string;
}

/**
 * Copy used when a locale has no string for the fallback, when its chunk cannot
 * be loaded, or when the crash happens before any translation is in memory.
 * Deliberately language-neutral in tone (short, plain English) so a broken
 * screen never ends up showing a raw key or an empty block.
 */
const NEUTRAL_TEXT: Pick<ErrorFallbackText, 'title' | 'message' | 'retry' | 'reload'> = {
  title: 'Interface stopped',
  message: 'The interface stopped rendering. Retry to mount it again; if it keeps happening, reload the app.',
  retry: 'Retry',
  reload: 'Reload',
};

/*
 * The error boundary renders above the language provider, so it cannot read the
 * context: it resolves the language the same way the provider does, straight
 * from storage (and then the browser), and reads the translation files itself.
 */

function readPersistedLocale(): LanguageCode {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved && SUPPORTED_LANGUAGES.some((language) => language.code === saved)) {
      return saved as LanguageCode;
    }
  } catch {
    // Storage can be unavailable (private mode): fall back to the browser.
  }

  if (typeof navigator !== 'undefined' && navigator.language) {
    const prefix = navigator.language.toLowerCase().split('-')[0];
    const matched = SUPPORTED_LANGUAGES.find((language) => language.code === prefix);
    if (matched) return matched.code;
  }

  return 'es';
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

/**
 * Merges whatever the locale carries with the neutral copy, key by key, so a
 * missing (or empty) string never blanks the screen.
 */
export function buildErrorFallbackText(
  source: Partial<Translations['errorBoundary']> | undefined,
  lang: LanguageCode
): ErrorFallbackText {
  const option = SUPPORTED_LANGUAGES.find((language) => language.code === lang);
  return {
    title: textOr(source?.title, NEUTRAL_TEXT.title),
    message: textOr(source?.message, NEUTRAL_TEXT.message),
    retry: textOr(source?.retry, NEUTRAL_TEXT.retry),
    reload: textOr(source?.reload, NEUTRAL_TEXT.reload),
    dir: option?.dir ?? 'ltr',
    lang,
  };
}

/**
 * Text available right now. Spanish is bundled and every other locale the
 * session already used is cached, so in practice this is the real translation
 * when it matters: the user was using the app in that language.
 */
export function getErrorFallbackText(): ErrorFallbackText {
  const lang = readPersistedLocale();
  const translations = lang === 'es' ? fallbackTranslations : getLoadedTranslations(lang);
  return buildErrorFallbackText(translations?.errorBoundary, lang);
}

/** Text for a cold start, where the locale chunk still has to be fetched. */
export async function loadErrorFallbackText(): Promise<ErrorFallbackText> {
  const lang = readPersistedLocale();
  if (lang === 'es') return buildErrorFallbackText(fallbackTranslations.errorBoundary, lang);

  const translations = await loadTranslations(lang);
  // `loadTranslations` answers with Spanish when the chunk fails: that is a
  // failed translation, not a Spanish UI, so the neutral copy is used instead.
  const source = translations === fallbackTranslations ? undefined : translations.errorBoundary;
  return buildErrorFallbackText(source, lang);
}
