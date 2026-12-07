import { describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  persistThemePreference,
  readThemePreference,
  resolveTheme,
  systemPrefersDark,
  THEME_STORAGE_KEY,
  type ThemeStorage,
} from './theme-preference';

const memory = (
  initial: Record<string, string> = {},
): ThemeStorage & { data: Map<string, string> } => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
};

const blocked: ThemeStorage = {
  getItem: () => {
    throw new DOMException('blocked', 'SecurityError');
  },
  setItem: () => {
    throw new DOMException('blocked', 'SecurityError');
  },
};

describe('readThemePreference', () => {
  it.each(['system', 'light', 'dark'] as const)('returns the stored choice "%s"', (choice) => {
    expect(readThemePreference(memory({ [THEME_STORAGE_KEY]: choice }))).toBe(choice);
  });

  it('defaults to following the system when nothing is stored', () => {
    expect(readThemePreference(memory())).toBe('system');
  });

  it('treats an unknown stored value as no choice', () => {
    expect(readThemePreference(memory({ [THEME_STORAGE_KEY]: 'sunlit' }))).toBe('system');
  });

  it('treats blocked storage as no choice instead of throwing', () => {
    expect(readThemePreference(blocked)).toBe('system');
  });
});

describe('persistThemePreference', () => {
  it('stores the choice under pm.theme', () => {
    const storage = memory();
    persistThemePreference(storage, 'dark');
    expect(storage.data.get('pm.theme')).toBe('dark');
  });

  it('does not throw when storage is blocked: the choice just is not remembered', () => {
    expect(() => {
      persistThemePreference(blocked, 'light');
    }).not.toThrow();
  });
});

describe('resolveTheme', () => {
  it('follows the system for "system" and ignores it for an explicit choice', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('systemPrefersDark', () => {
  it('is false where matchMedia does not exist', () => {
    expect(systemPrefersDark({} as Pick<Window, 'matchMedia'>)).toBe(false);
  });

  it('reads the dark colour-scheme query', () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
    }));
    expect(systemPrefersDark({ matchMedia } as unknown as Pick<Window, 'matchMedia'>)).toBe(true);
  });
});

describe('applyTheme', () => {
  it('puts the theme on <html data-theme>', () => {
    applyTheme(document.documentElement, 'dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    applyTheme(document.documentElement, 'light');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });
});
