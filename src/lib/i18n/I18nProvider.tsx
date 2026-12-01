"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { zh } from "./dictionary";
import {
  LANG_COOKIE,
  LANG_COOKIE_MAX_AGE,
  langLocale,
  translate,
  type Lang,
  type TranslateVars,
} from "./lang";

type I18nValue = {
  lang: Lang;
  /** "zh-CN" or "en-US", for toLocaleDateString and friends. */
  locale: string;
  setLang: (lang: Lang) => void;
  /** Translate English source text; {name} placeholders are filled from vars. */
  t: (english: string, vars?: TranslateVars) => string;
};

const fallback: I18nValue = {
  lang: "en",
  locale: langLocale("en"),
  setLang: () => {},
  t: (english, vars) => translate(zh, "en", english, vars),
};

const I18nContext = createContext<I18nValue>(fallback);

export function I18nProvider({ initialLang, children }: { initialLang: Lang; children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=${LANG_COOKIE_MAX_AGE}; samesite=lax`;
    document.documentElement.lang = langLocale(next);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      locale: langLocale(lang),
      setLang,
      t: (english, vars) => translate(zh, lang, english, vars),
    }),
    [lang, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
