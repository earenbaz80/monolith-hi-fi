import type { LanguageCode, Translations } from './types';
import es from './locales/es';

export * from './types';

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

export function loadTranslations(code: LanguageCode): Promise<Translations> {
  return localeLoaders[code]()
    .then((mod) => mod.default)
    .catch(() => es);
}
