import type { LanguageCode, Translations } from './types';
import es from './locales/es';

export * from './types';

/** The language the app remembers between sessions. */
export const LANGUAGE_STORAGE_KEY = 'monolith-lang-v1';

/** Spanish is bundled: it is the default and the fallback for every language. */
export { es as fallbackTranslations };

/**
 * Every other language is a separate chunk loaded on demand, so the initial
 * bundle only carries the strings the current session actually renders.
 */
const localeLoaders: Record<LanguageCode, () => Promise<{ default: Translations }>> = {
  es: () => Promise.resolve({ default: es }),
  en: () => import('./locales/en'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
  pt: () => import('./locales/pt'),
  it: () => import('./locales/it'),
  ja: () => import('./locales/ja'),
  ko: () => import('./locales/ko'),
  zh: () => import('./locales/zh'),
  ru: () => import('./locales/ru'),
  ar: () => import('./locales/ar'),
  hi: () => import('./locales/hi'),
};

/**
 * Chunks already resolved in this session. The language provider fills it by
 * calling `loadTranslations`; a screen rendered outside that provider (the
 * error boundary) reads it so it does not have to wait for a network chunk.
 */
const loadedTranslations = new Map<LanguageCode, Translations>([['es', es]]);

export function getLoadedTranslations(code: LanguageCode): Translations | undefined {
  return loadedTranslations.get(code);
}

export function loadTranslations(code: LanguageCode): Promise<Translations> {
  const cached = loadedTranslations.get(code);
  if (cached) return Promise.resolve(cached);
  return localeLoaders[code]()
    .then((mod) => {
      loadedTranslations.set(code, mod.default);
      return mod.default;
    })
    .catch(() => es);
}
