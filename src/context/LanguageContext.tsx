import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  fallbackTranslations,
  LanguageCode,
  LanguageOption,
  loadTranslations,
  SUPPORTED_LANGUAGES,
  Translations,
} from '../i18n/translations';

const LANGUAGE_STORAGE_KEY = 'monolith-lang-v1';

function detectInitialLanguage(): LanguageCode {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved && SUPPORTED_LANGUAGES.some((l) => l.code === saved)) {
      return saved as LanguageCode;
    }
  } catch {
    // ignore storage errors
  }

  if (typeof navigator !== 'undefined' && navigator.language) {
    const prefix = navigator.language.toLowerCase().split('-')[0];
    const matched = SUPPORTED_LANGUAGES.find((l) => l.code === prefix);
    if (matched) return matched.code;
  }

  return 'es';
}

interface LanguageContextValue {
  lang: LanguageCode;
  dir: 'ltr' | 'rtl';
  setLang: (code: LanguageCode) => void;
  t: Translations;
  languages: LanguageOption[];
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'es',
  dir: 'ltr',
  setLang: () => {},
  t: fallbackTranslations,
  languages: SUPPORTED_LANGUAGES,
});

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [lang, setLangState] = useState<LanguageCode>(() => detectInitialLanguage());
  // Spanish ships in the main bundle, so it doubles as the first paint and as
  // the fallback while another language chunk is still loading.
  const [t, setT] = useState<Translations>(fallbackTranslations);

  const setLang = useCallback((code: LanguageCode) => {
    setLangState(code);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadTranslations(lang).then((translations) => {
      if (!cancelled) setT(translations);
    });
    return () => {
      cancelled = true;
    };
  }, [lang]);

  const currentOption = useMemo(
    () => SUPPORTED_LANGUAGES.find((l) => l.code === lang) ?? SUPPORTED_LANGUAGES[0],
    [lang]
  );

  useEffect(() => {
    document.documentElement.lang = lang;
    // RTL locales need the document direction too, not just per-component dir props.
    document.documentElement.dir = currentOption.dir;
  }, [currentOption.dir, lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      dir: currentOption.dir,
      setLang,
      t,
      languages: SUPPORTED_LANGUAGES,
    }),
    [currentOption.dir, lang, setLang, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useI18n(): LanguageContextValue {
  return useContext(LanguageContext);
}
