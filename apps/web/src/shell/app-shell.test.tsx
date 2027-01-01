import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LANGUAGE_STORAGE_KEY } from '../i18n/language-preference';
import type { Language } from '../i18n/resources';
import { seriousViolations } from '../test/axe';
import { TEST_PROJECT } from '../test/fake-ids';
import { renderApp } from '../test/render-app';

describe.each([
  { language: 'en', dir: 'ltr' },
  { language: 'ar', dir: 'rtl' },
] as const satisfies readonly { language: Language; dir: string }[])(
  'app shell in $language ($dir)',
  ({ language, dir }) => {
    it('sets_html_lang_and_dir', async () => {
      await renderApp({ path: '/my-work', language });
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
      await renderApp({ path: '/my-work', language });
      const main = await screen.findByRole('main');

      expect(screen.getAllByRole('main')).toHaveLength(1);
      expect(within(main).getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('navigation')).toHaveAccessibleName();
    });
  },
);

describe('keyboard and focus', () => {
  it('makes_the_skip_link_the_first_tab_stop_and_moves_focus_to_main', async () => {
    await renderApp({ path: '/my-work' });
    const skip = await screen.findByRole('link', { name: 'Skip to main content' });

    await userEvent.tab();
    expect(skip).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('reaches_every_control_with_the_keyboard_in_a_sensible_order', async () => {
    await renderApp({ path: '/my-work' });
    await screen.findByRole('main');
    const order: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      await userEvent.tab();
      const element = document.activeElement;
      order.push(element?.getAttribute('aria-label') ?? element?.textContent.trim() ?? '');
    }
    expect(order).toEqual([
      'Skip to main content',
      // The menu button of a narrow screen; CSS hides it on a wide one, which jsdom cannot.
      'Menu',
      'MubinFlow - Projects',
      'Switch project',
      'Switch language to العربية',
      'Updates',
      'Account menu for Dev User',
      'Collapsible navigation',
    ]);
  });
});

describe('language switch', () => {
  it('flips_to_arabic_rtl_updates_the_text_and_persists_the_choice', async () => {
    await renderApp({ path: '/my-work' });
    await userEvent.click(
      await screen.findByRole('button', { name: /Switch language to العربية/ }),
    );

    await waitFor(() => {
      expect(document.documentElement.dir).toBe('rtl');
    });
    expect(document.documentElement.lang).toBe('ar');
    expect(await screen.findByRole('heading', { level: 1, name: 'مهامي' })).toBeInTheDocument();
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('ar');
  });

  it('flips_back_to_english_ltr', async () => {
    await renderApp({ path: '/my-work', language: 'ar' });
    await userEvent.click(await screen.findByRole('button', { name: /قائمة الحساب/ }));
    await userEvent.click(screen.getByRole('button', { name: /English/ }));

    await waitFor(() => {
      expect(document.documentElement.dir).toBe('ltr');
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'My work' })).toBeInTheDocument();
  });
});

describe('phone menu', () => {
  it('opens_the_same_links_and_closes_on_choosing_one', async () => {
    await renderApp({ path: '/status' });
    const button = await screen.findByRole('button', { name: 'Menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(button);
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
    if (!panel) throw new Error('The menu button names no open panel.');
    await userEvent.click(within(panel).getByRole('link', { name: 'Home' }));

    expect(button).toHaveAttribute('aria-expanded', 'false');
    // Home is the page of the one project this person has.
    expect(
      await screen.findByRole('heading', { level: 1, name: TEST_PROJECT.name }),
    ).toBeInTheDocument();
  });
});

describe('user menu', () => {
  it('holds_the_theme_and_the_header_holds_the_language', async () => {
    await renderApp({ path: '/my-work' });
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }));

    expect(screen.getByRole('group', { name: 'Colour theme' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Switch language to/ })).toBeInTheDocument();
    expect(screen.getByText('Theme')).toBeInTheDocument();
  });

  it('opens_closes_with_escape_returning_focus_and_signs_out', async () => {
    const { api, assign } = await renderApp({ path: '/my-work' });
    const trigger = await screen.findByRole('button', { name: /Account menu for Dev User/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/signed-out');
    });
    expect(api.call.mock.calls.map(([route]) => route.operationId)).toContain('logout');
  });

  it('closes_when_the_user_clicks_elsewhere', async () => {
    await renderApp({ path: '/my-work' });
    const trigger = await screen.findByRole('button', { name: /Account menu/ });
    await userEvent.click(trigger);

    await userEvent.click(screen.getByRole('main'));

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
