import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { browserPreferenceStorage } from '../i18n/browser-storage';
import {
  applyTheme,
  DARK_SCHEME_QUERY,
  persistThemePreference,
  readThemePreference,
  resolveTheme,
  systemPrefersDark,
  type ResolvedTheme,
  type ThemePreference,
  type ThemeStorage,
} from './theme-preference';

interface ThemeContextValue {
  /** What the person chose: `system`, `light` or `dark`. */
  readonly preference: ThemePreference;
  /** What is on screen: `light` or `dark`. */
  readonly theme: ResolvedTheme;
  readonly setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Holds the theme choice, keeps `<html data-theme>` in step with it (and with the system setting
 * while the choice is `system`), and remembers the choice per browser.
 */
export function ThemeProvider({
  storage,
  children,
}: {
  /** Defaults to the browser's storage, or an in-memory stand-in where it is blocked. */
  readonly storage?: ThemeStorage;
  readonly children: ReactNode;
}) {
  const [store] = useState<ThemeStorage>(() => storage ?? browserPreferenceStorage());
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    readThemePreference(store),
  );
  const [systemDark, setSystemDark] = useState<boolean>(() => systemPrefersDark());

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(DARK_SCHEME_QUERY);
    const onChange = (): void => {
      setSystemDark(query.matches);
    };
    query.addEventListener('change', onChange);
    return () => {
      query.removeEventListener('change', onChange);
    };
  }, []);

  const theme = resolveTheme(preference, systemDark);
  useEffect(() => {
    applyTheme(document.documentElement, theme);
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      theme,
      setPreference: (next) => {
        persistThemePreference(store, next);
        setPreferenceState(next);
      },
    }),
    [preference, theme, store],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error('useTheme must be used inside <ThemeProvider>.');
  return value;
}
