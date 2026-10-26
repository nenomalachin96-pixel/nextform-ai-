import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'it' | 'es';
const KEY = 'nextform-lang';
type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (it: string, es: string) => string; locale: string };
const I18nCtx = createContext<Ctx | null>(null);

function initial(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'it' || v === 'es') return v;
  } catch { /* ignore */ }
  return 'it';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const value = useMemo<Ctx>(() => ({
    lang, setLang,
    t: (it, es) => (lang === 'es' ? es : it),
    locale: lang === 'es' ? 'es-ES' : 'it-IT',
  }), [lang, setLang]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export function useI18n() {
  const c = useContext(I18nCtx);
  if (!c) throw new Error('I18n missing');
  return c;
}
