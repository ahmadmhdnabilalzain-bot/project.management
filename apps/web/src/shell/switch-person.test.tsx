import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render-app';

describe('switching to another person in a demo', () => {
  it.each([
    ['en', 'Switch person'],
    ['ar', 'تغيير الشخص'],
  ] as const)('is_one_click_from_the_page_in_%s', async (language, name) => {
    const { assign } = await renderApp({ language, deploymentProfile: 'demo' });

    await userEvent.click(await screen.findByRole('button', { name }));

    // The demo's edge turns this into the page where a person is chosen.
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('/signed-out');
    });
  });

  it.each(['local', 'production'] as const)('is_not_offered_in_%s', async (deploymentProfile) => {
    await renderApp({ deploymentProfile });
    await screen.findByRole('main');

    expect(screen.queryByRole('button', { name: 'Switch person' })).not.toBeInTheDocument();
  });
});
