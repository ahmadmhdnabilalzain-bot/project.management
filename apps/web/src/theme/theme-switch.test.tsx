import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../i18n';
import type { Language } from '../i18n/resources';
import { THEME_STORAGE_KEY, type ThemeStorage } from './theme-preference';
import { ThemeProvider } from './theme-provider';
import { ThemeSwitch } from './theme-switch';

async function renderSwitch(options: { language?: Language; storage?: ThemeStorage } = {}) {
  const { language = 'en', storage = window.localStorage } = options;
  const i18n = await createI18n({
    storage: window.localStorage,
    browserLanguages: [language],
    root: document.documentElement,
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <ThemeProvider storage={storage}>
        <ThemeSwitch />
      </ThemeProvider>
    </I18nextProvider>,
  );
}

const html = (): HTMLElement => document.documentElement;

afterEach(() => {
  html().removeAttribute('data-theme');
  vi.unstubAllGlobals();
});

describe('ThemeSwitch', () => {
  it('offers System, Light and Dark, with System selected by default', async () => {
    await renderSwitch();
    expect(screen.getByRole('group', { name: 'Colour theme' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('applies the choice to <html>, marks it selected and remembers it', async () => {
    await renderSwitch();
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(html()).toHaveAttribute('data-theme', 'dark');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    await userEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(html()).toHaveAttribute('data-theme', 'light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('starts from the remembered choice', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    await renderSwitch();
    expect(html()).toHaveAttribute('data-theme', 'dark');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('follows the system while the choice is System, and when the system changes', async () => {
    const listeners = new Set<() => void>();
    const query = {
      matches: true,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal('matchMedia', () => query);
    await renderSwitch();
    expect(html()).toHaveAttribute('data-theme', 'dark');

    query.matches = false;
    await vi.waitFor(() => {
      listeners.forEach((listener) => {
        listener();
      });
      expect(html()).toHaveAttribute('data-theme', 'light');
    });
  });

  it('still works, for this page view, when storage is blocked', async () => {
    const blocked: ThemeStorage = {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    };
    await renderSwitch({ storage: blocked });
    await userEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(html()).toHaveAttribute('data-theme', 'dark');
  });

  it('is translated in Arabic', async () => {
    await renderSwitch({ language: 'ar' });
    expect(screen.getByRole('group', { name: 'مظهر الواجهة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'داكن' })).toBeInTheDocument();
  });
});
