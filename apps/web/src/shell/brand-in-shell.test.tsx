import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render-app';

/** The product name and wordmark where people meet them: the top bar and the browser tab. */
describe('brand in the shell', () => {
  it('shows the wordmark (ink for light, paper for dark) and the English descriptor in the top bar', async () => {
    await renderApp({ path: '/my-work' });
    const home = await screen.findByRole('link', { name: 'MubinFlow - Projects' });
    const logos = within(home).getAllByAltText('MubinFlow');
    expect(logos.map((logo) => logo.getAttribute('src'))).toEqual([
      '/brand/mubinflow-wordmark-ink.svg',
      '/brand/mubinflow-wordmark-paper.svg',
    ]);
    // Only one of the two is shown at a time: the paper one is hidden until the theme is dark.
    expect(logos[0]).toHaveClass('dark:hidden');
    expect(logos[1]).toHaveClass('hidden', 'dark:block');
    // One logo: the descriptor is drawn in the wordmark's letters, at its height, on its baseline.
    const descriptor = within(home).getByRole('img', { name: 'Projects' });
    expect(descriptor.parentElement).toHaveClass('items-baseline');
    expect(descriptor).toHaveClass('h-[0.795em]');
    expect(logos[0]).toHaveClass('h-[0.795em]');
    expect(within(home).queryByText('Projects')).toBeNull();
    expect(home).toHaveAttribute('href', '/');
  });

  it('keeps the Latin wordmark in the Arabic interface and translates only the descriptor', async () => {
    await renderApp({ path: '/my-work', language: 'ar' });
    const home = await screen.findByRole('link', { name: 'MubinFlow - المشاريع' });
    expect(within(home).getAllByAltText('MubinFlow')).toHaveLength(2);
    expect(within(home).getByText('المشاريع')).toBeInTheDocument();
  });

  it('puts the page first and a short suffix in the tab title', async () => {
    await renderApp({ path: '/my-work' });
    await screen.findByRole('main');
    await waitFor(() => {
      expect(document.title).toBe('My work · MubinFlow');
    });
  });

  it('titles a page in Arabic with the same Latin suffix', async () => {
    await renderApp({ language: 'ar', path: '/status' });
    await screen.findByRole('main');
    await waitFor(() => {
      expect(document.title).toMatch(/ · MubinFlow$/);
      expect(document.title).not.toContain('My work');
    });
  });

  it('shows the wordmark with the descriptor on the sign-in hand-off screen', async () => {
    await renderApp({ user: null });
    expect(await screen.findAllByAltText('MubinFlow')).toHaveLength(2);
    expect(screen.getByRole('img', { name: 'Projects' })).toBeInTheDocument();
  });
});
