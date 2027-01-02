import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { secrets } from '../platform/store';
import { setDirection } from '../platform/direction';
import { ar, en, type Word } from '../ui/words';

export type Language = 'en' | 'ar';

interface Speech {
  readonly language: Language;
  readonly t: (word: Word) => string;
  readonly toggle: () => Promise<void>;
}

const Context = createContext<Speech | null>(null);

export function useWords(): Speech {
  const speech = useContext(Context);
  if (speech === null) throw new Error('useWords outside LanguageProvider');
  return speech;
}

export function LanguageProvider({ children }: { readonly children: ReactNode }) {
  const [language, setLanguage] = useState<Language>('en');

  useEffect(() => {
    void secrets.read('language').then((kept) => {
      if (kept === 'ar') setLanguage('ar');
    });
  }, []);
  useEffect(() => {
    setDirection(language);
  }, [language]);

  const speech = useMemo<Speech>(
    () => ({
      language,
      t: (word) => (language === 'ar' ? ar : en)[word],
      async toggle() {
        const next = language === 'ar' ? 'en' : 'ar';
        await secrets.write('language', next);
        setLanguage(next);
      },
    }),
    [language],
  );
  return <Context.Provider value={speech}>{children}</Context.Provider>;
}
