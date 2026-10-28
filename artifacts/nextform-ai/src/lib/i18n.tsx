import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'it' | 'es';
const KEY = 'nextform-lang';
type Ctx = {
  lang: Lang;
  setLang: (l: Lang) => void;
  setProfileLang: (l: Lang) => void;
  manualChoiceVersion: number;
  t: (it: string, es: string) => string;
  locale: string;
};
const I18nCtx = createContext<Ctx | null>(null);

export function translate(lang: Lang, it: string, es: string): string {
  return lang === 'es' ? es : it;
}

function initial(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'it' || v === 'es') return v;
  } catch { /* ignore */ }
  return 'it';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  const [manualChoiceVersion, setManualChoiceVersion] = useState(0);
  const persistLocal = useCallback((l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  }, []);
  const setLang = useCallback((l: Lang) => {
    persistLocal(l);
    setManualChoiceVersion((version) => version + 1);
  }, [persistLocal]);
  const setProfileLang = useCallback((l: Lang) => persistLocal(l), [persistLocal]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const value = useMemo<Ctx>(() => ({
    lang, setLang, setProfileLang, manualChoiceVersion,
    t: (it, es) => translate(lang, it, es),
    locale: lang === 'es' ? 'es-ES' : 'it-IT',
  }), [lang, setLang, setProfileLang, manualChoiceVersion]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export function useI18n() {
  const c = useContext(I18nCtx);
  if (!c) throw new Error('I18n missing');
  return c;
}
