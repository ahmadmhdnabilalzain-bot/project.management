import { describeError, logger } from '../observability/logger';

/**
 * The theme choice: follow the system (the default), or force light or dark. Light and dark are
 * equals (docs/design/brand-and-theme.md). The choice is kept per browser, in storage that may be
 * blocked, so every read and write is guarded and the page renders correctly without it.
 *
 * `public/theme-boot.js` repeats the key and the resolution so the right theme is on `<html>`
 * before the first paint (no flash). `theme-boot.test.ts` holds the two in step.
 */
export const THEME_STORAGE_KEY = 'pm.theme';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system';

export type ResolvedTheme = 'light' | 'dark';

/** The media query that says the system is set to dark. */
export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some((preference) => preference === value);
}

/** The stored choice, else `system`. An unreadable or unknown value is the same as no choice. */
export function readThemePreference(storage: ThemeStorage): ThemePreference {
  try {
    const value = storage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : DEFAULT_THEME_PREFERENCE;
  } catch {
    // Reading is best-effort: a blocked store is the same as "no choice yet".
    return DEFAULT_THEME_PREFERENCE;
  }
}

export function persistThemePreference(storage: ThemeStorage, preference: ThemePreference): void {
  try {
    storage.setItem(THEME_STORAGE_KEY, preference);
  } catch (error) {
    // The choice still applies for this page view; only persistence is lost, so say so.
    logger.warn('Could not persist the theme preference.', describeError(error));
  }
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light';
  return preference;
}

/** Whether the system is set to dark. False where `matchMedia` does not exist (tests, old engines). */
export function systemPrefersDark(win: Pick<Window, 'matchMedia'> = window): boolean {
  return typeof win.matchMedia === 'function' && win.matchMedia(DARK_SCHEME_QUERY).matches;
}

/**
 * Puts the theme on `<html data-theme>` (the tokens switch by themselves) and tells the browser
 * chrome its colour, read from the canvas token so no colour is written here.
 */
export function applyTheme(root: HTMLElement, theme: ResolvedTheme): void {
  root.setAttribute('data-theme', theme);
  const canvas = getComputedStyle(root).getPropertyValue('--color-canvas').trim();
  if (canvas !== '') {
    root.ownerDocument.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
  }
}
