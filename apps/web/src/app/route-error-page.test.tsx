import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../observability/logger';
import { renderUi } from '../test/render-ui';
import { RouteError, RouteErrorPage } from './route-error-page';

const reload = vi.fn();
const reset = vi.fn();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  reload.mockReset();
  reset.mockReset();
});

async function tryAgain(Boundary: typeof RouteError, error: Error): Promise<void> {
  vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('location', { reload });
  await renderUi(<Boundary error={error} reset={reset} />);
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
}

describe.each([
  ['inside the frame', RouteError],
  ['of the whole page', RouteErrorPage],
] as const)('the error boundary %s', (_name, Boundary) => {
  // What each browser engine, and the bundler's preload, says of code that did not arrive.
  it.each([
    'Failed to fetch dynamically imported module: http://x.invalid/assets/route-1a2b.js',
    'error loading dynamically imported module: http://x.invalid/assets/route-1a2b.js',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/route-1a2b.css',
  ])('loads_the_page_again_after: %s', async (message) => {
    await tryAgain(Boundary, new TypeError(message));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it('only_draws_again_after_any_other_failure', async () => {
    await tryAgain(Boundary, new Error('Cannot read properties of undefined'));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
