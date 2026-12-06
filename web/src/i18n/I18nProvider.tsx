import React from 'react';
import type { CatalogTechnique, CategoryMeta } from '@shared/types/technique';
import { categoryText, techniqueText, type TechniqueTextView } from './content';
import { dictionaries, interpolate, type UIKey } from './dictionary';
import { isLang, LANG_STORAGE_KEY, type Lang } from './lang';

interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: UIKey, vars?: Record<string, string | number>) => string;
  category: (category: CategoryMeta) => { title: string; description: string };
  tech: (tech: CatalogTechnique) => TechniqueTextView;
}

const I18nContext = React.createContext<I18nValue | null>(null);

function resolveInitialLang(): Lang {
  const fromUrl = new URLSearchParams(window.location.search).get('lang');
  if (isLang(fromUrl)) return fromUrl;
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (isLang(stored)) return stored;
  } catch {
    // localStorage can be unavailable in private modes; fall through to navigator.
  }
  return window.navigator.language?.toLowerCase().startsWith('en') ? 'en' : 'zh';
}

function syncDocument(lang: Lang) {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.title = dictionaries[lang]['doc.title'];
  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute('content', dictionaries[lang]['doc.description']);
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = React.useState<Lang>(resolveInitialLang);

  const setLang = React.useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures; the URL still carries the choice.
    }
    const url = new URL(window.location.href);
    if (next === 'zh') url.searchParams.delete('lang');
    else url.searchParams.set('lang', next);
    window.history.replaceState(null, '', url);
  }, []);

  React.useEffect(() => {
    syncDocument(lang);
  }, [lang]);

  React.useEffect(() => {
    const onPopState = () => {
      const fromUrl = new URLSearchParams(window.location.search).get('lang');
      if (isLang(fromUrl)) setLangState(fromUrl);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const value = React.useMemo<I18nValue>(() => {
    const dict = dictionaries[lang];
    return {
      lang,
      setLang,
      t: (key, vars) => interpolate(dict[key], vars),
      category: (category) => categoryText(category, lang),
      tech: (tech) => techniqueText(tech, lang),
    };
  }, [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nValue {
  const value = React.useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside <I18nProvider>');
  return value;
}
