import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test/render-app';

const PROJECT = '20000000-0000-4000-8000-000000000001';

describe('a project page opened without a session', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([`/projects/${PROJECT}`, `/projects/${PROJECT}/document-control/submittals`])(
    'leads to the sign-in page without failing on the way (%s)',
    async (path) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { router } = await renderApp({ path, user: null });

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/sign-in');
      });
      expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
      expect(errors.mock.calls.flat().map(String).join('\n')).not.toContain('useCurrentProject');
    },
  );
});
