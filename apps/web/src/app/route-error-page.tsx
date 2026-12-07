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

/** Error boundary of a route inside the shell: the frame stays, only the page area shows the error. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  useLogRouteError(error);
  return <ErrorState error={error} onRetry={reset} headingLevel={1} />;
}

/** Root error boundary: a failure in the frame itself, so it renders its own `<main>`. */
export function RouteErrorPage({ error, reset }: ErrorComponentProps) {
  useLogRouteError(error);
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg p-8">
      <ErrorState error={error} onRetry={reset} headingLevel={1} />
    </main>
  );
}
