import { type ErrorComponentProps } from '@tanstack/react-router';
import { useEffect } from 'react';
import { ErrorState } from '../components/ui';
import { describeError, logger } from '../observability/logger';

/** Logs the failure once; the screen shows only the safe summary. */
function useLogRouteError(error: unknown): void {
  useEffect(() => {
    logger.error('Unhandled error while rendering a route.', describeError(error));
  }, [error]);
}

/** What the browsers, and the bundler's preload, say when a screen's code did not arrive. */
const CODE_NOT_LOADED =
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/**
 * A failed `import()` is remembered for the life of the page, and after a release the file is
 * gone: drawing again cannot help, loading the page again can. Only when the person asks, so
 * there is no reload loop.
 */
function retryOf(error: unknown, reset: () => void): () => void {
  if (error instanceof Error && CODE_NOT_LOADED.test(error.message)) {
    return () => {
      window.location.reload();
    };
  }
  return reset;
}

/** Error boundary of a route inside the shell: the frame stays, only the page area shows the error. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  useLogRouteError(error);
  return <ErrorState error={error} onRetry={retryOf(error, reset)} headingLevel={1} />;
}

/** Root error boundary: a failure in the frame itself, so it renders its own `<main>`. */
export function RouteErrorPage({ error, reset }: ErrorComponentProps) {
  useLogRouteError(error);
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg p-8">
      <ErrorState error={error} onRetry={retryOf(error, reset)} headingLevel={1} />
    </main>
  );
}
