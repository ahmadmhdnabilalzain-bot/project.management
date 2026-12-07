import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { LANGUAGE_STORAGE_KEY } from '../i18n/language-preference';
import type { Language } from '../i18n/resources';
import { fakeAuth, renderApp } from '../test/render-app';

async function seriousViolations(): Promise<string[]> {
  const results = await axe.run(document.documentElement, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    },
    // jsdom has no layout engine, so contrast is verified in the Playwright e2e instead.
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    );
}

describe.each([
  { language: 'en', dir: 'ltr' },
  { language: 'ar', dir: 'rtl' },
] as const satisfies readonly { language: Language; dir: string }[])(
  'app shell in $language ($dir)',
  ({ language, dir }) => {
    it('sets_html_lang_and_dir', async () => {
      await renderApp({ language });
      await screen.findByRole('main');
      expect(document.documentElement.lang).toBe(language);
      expect(document.documentElement.dir).toBe(dir);
    });

    it.each(['/', '/status', '/missing'])(
      'has_no_serious_or_critical_axe_violations_on_%s',
      async (path) => {
        await renderApp({ language, path });
        await screen.findByRole('main');
        await screen.findByRole('heading', { level: 1 });

        expect(await seriousViolations()).toEqual([]);
      },
    );

    it('has_one_main_landmark_one_h1_and_a_labelled_navigation', async () => {
      await renderApp({ language });
      const main = await screen.findByRole('main');

      expect(screen.getAllByRole('main')).toHaveLength(1);
      expect(within(main).getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('navigation')).toHaveAccessibleName();
    });
  },
);

describe('keyboard and focus', () => {
  it('makes_the_skip_link_the_first_tab_stop_and_moves_focus_to_main', async () => {
    await renderApp();
    const skip = await screen.findByRole('link', { name: 'Skip to main content' });

    await userEvent.tab();
    expect(skip).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('reaches_every_control_with_the_keyboard_in_a_sensible_order', async () => {
    await renderApp();
    await screen.findByRole('main');
    const order: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab();
      const element = document.activeElement;
      order.push(element?.getAttribute('aria-label') ?? element?.textContent.trim() ?? '');
    }
    expect(order.slice(0, 5)).toEqual([
      'Skip to main content',
      'Switch language to العربية',
      'Account menu for Dev User',
      'Dashboard',
      'System status',
    ]);
  });
});

describe('language switch', () => {
  it('flips_to_arabic_rtl_updates_the_text_and_persists_the_choice', async () => {
    await renderApp();
    await userEvent.click(
      await screen.findByRole('button', { name: /Switch language to العربية/ }),
    );

    await waitFor(() => {
      expect(document.documentElement.dir).toBe('rtl');
    });
    expect(document.documentElement.lang).toBe('ar');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'لوحة المعلومات' }),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('ar');
  });

  it('flips_back_to_english_ltr', async () => {
    await renderApp({ language: 'ar' });
    await userEvent.click(await screen.findByRole('button', { name: /English/ }));

    await waitFor(() => {
      expect(document.documentElement.dir).toBe('ltr');
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });
});

describe('user menu', () => {
  it('opens_closes_with_escape_returning_focus_and_signs_out', async () => {
    const auth = fakeAuth();
    await renderApp({ auth });
    const trigger = await screen.findByRole('button', { name: /Account menu for Dev User/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(auth.signoutRedirect).toHaveBeenCalledTimes(1);
  });

  it('closes_when_the_user_clicks_elsewhere', async () => {
    await renderApp();
    const trigger = await screen.findByRole('button', { name: /Account menu/ });
    await userEvent.click(trigger);

    await userEvent.click(screen.getByRole('main'));

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
