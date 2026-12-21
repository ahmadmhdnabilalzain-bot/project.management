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
  readonly chrome?: string | null;
}): { readonly theme: string | null; readonly chromeColour: string | null } {
  const {
    stored,
    systemDark = false,
    storageThrows = false,
    noMatchMedia = false,
    chrome = CHROME_META,
  } = options;
  const run = (win: Window, doc: Document): void => {
    // The repository's own script, run in a sandbox that has only the `window` and `document` given.
    runInNewContext(BOOT, { window: win, document: doc });
  };
  const doc = document.implementation.createHTMLDocument('boot');
  if (chrome !== null) doc.head.innerHTML = chrome;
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
  return {
    theme: doc.documentElement.getAttribute('data-theme'),
    chromeColour: doc.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null,
  };
}

/** The real browser-chrome tag from index.html, so the test follows any change to it. */
const CHROME_META = /<meta name="theme-color"[^>]*>/.exec(HTML)?.[0] ?? '';
const attribute = (name: string): string =>
  new RegExp(`${name}="([^"]+)"`).exec(CHROME_META)?.[1] ?? '';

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
      expect(runBoot({ stored, systemDark }).theme).toBe(
        resolveTheme(stored satisfies ThemePreference, systemDark),
      );
    },
  );

  it('follows the system when nothing is stored', () => {
    expect(runBoot({ systemDark: true }).theme).toBe('dark');
    expect(runBoot({ systemDark: false }).theme).toBe('light');
  });

  it('ignores an unknown stored value', () => {
    expect(runBoot({ stored: 'sunlit', systemDark: true }).theme).toBe('dark');
  });

  it('falls back to the system when storage throws, and to light when there is no matchMedia', () => {
    expect(runBoot({ storageThrows: true, systemDark: true }).theme).toBe('dark');
    expect(runBoot({ storageThrows: true, noMatchMedia: true }).theme).toBe('light');
  });

  it("sets the browser chrome colour to the chosen theme's canvas from the tag's data attributes", () => {
    expect(CHROME_META).not.toBe('');
    expect(runBoot({ stored: 'dark' }).chromeColour).toBe(attribute('data-dark'));
    expect(runBoot({ stored: 'light', systemDark: true }).chromeColour).toBe(
      attribute('data-light'),
    );
    expect(runBoot({ systemDark: true }).chromeColour).toBe(attribute('data-dark'));
  });

  it('still sets the theme when the page has no theme-color tag', () => {
    expect(runBoot({ stored: 'dark', chrome: null })).toEqual({
      theme: 'dark',
      chromeColour: null,
    });
  });
});
