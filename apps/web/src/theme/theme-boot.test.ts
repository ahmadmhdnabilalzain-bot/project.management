import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveTheme, THEME_STORAGE_KEY, type ThemePreference } from './theme-preference';

/**
 * public/theme-boot.js runs before the app, so the right theme is on <html> at first paint. It is
 * a separate classic script (the CSP allows 'self' scripts only), so it repeats the storage key
 * and the resolution. These tests run the real file against the real module to keep them in step.
 */
const BOOT = readFileSync(join(import.meta.dirname, '..', '..', 'public', 'theme-boot.js'), 'utf8');
const HTML = readFileSync(join(import.meta.dirname, '..', '..', 'index.html'), 'utf8');

function runBoot(options: {
  readonly stored?: string;
  readonly systemDark?: boolean;
  readonly storageThrows?: boolean;
  readonly noMatchMedia?: boolean;
}): string | null {
  const { stored, systemDark = false, storageThrows = false, noMatchMedia = false } = options;
  const run = (win: Window, doc: Document): void => {
    // The repository's own script, run in a sandbox that has only the `window` and `document` given.
    runInNewContext(BOOT, { window: win, document: doc });
  };
  const doc = document.implementation.createHTMLDocument('boot');
  const win = {
    localStorage: {
      getItem: (key: string): string | null => {
        if (storageThrows) throw new DOMException('blocked', 'SecurityError');
        return key === THEME_STORAGE_KEY && stored !== undefined ? stored : null;
      },
    },
    matchMedia: noMatchMedia
      ? undefined
      : (query: string) => ({ matches: systemDark && query === '(prefers-color-scheme: dark)' }),
  } as unknown as Window;
  run(win, doc);
  return doc.documentElement.getAttribute('data-theme');
}

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

describe('public/theme-boot.js', () => {
  it('is loaded from <head> as a file, not inline (the CSP allows scripts from self only)', () => {
    expect(HTML).toContain('<script src="/theme-boot.js"></script>');
  });

  it.each([
    ['system', true],
    ['system', false],
    ['light', true],
    ['light', false],
    ['dark', true],
    ['dark', false],
  ] as const)(
    'with the choice "%s" and system dark = %s it agrees with resolveTheme',
    (stored, systemDark) => {
      expect(runBoot({ stored, systemDark })).toBe(
        resolveTheme(stored satisfies ThemePreference, systemDark),
      );
    },
  );

  it('follows the system when nothing is stored', () => {
    expect(runBoot({ systemDark: true })).toBe('dark');
    expect(runBoot({ systemDark: false })).toBe('light');
  });

  it('ignores an unknown stored value', () => {
    expect(runBoot({ stored: 'sunlit', systemDark: true })).toBe('dark');
  });

  it('falls back to the system when storage throws, and to light when there is no matchMedia', () => {
    expect(runBoot({ storageThrows: true, systemDark: true })).toBe('dark');
    expect(runBoot({ storageThrows: true, noMatchMedia: true })).toBe('light');
  });
});
