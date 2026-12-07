import { type ErrorComponentProps } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/errors';
import { describeError, logger } from '../observability/logger';

/** Root error boundary: every uncaught render or loader error lands here, is logged, and is shown safely. */
export function RouteErrorPage({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation('common');

  useEffect(() => {
    logger.error('Unhandled error while rendering a route.', describeError(error));
  }, [error]);

  const requestId = error instanceof ApiError ? error.requestId : undefined;
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto flex max-w-lg flex-col items-start gap-4 p-8"
    >
      <h1 className="text-2xl font-semibold">{t('error.title')}</h1>
      <p role="alert">{t('error.body')}</p>
      {requestId && <p className="text-sm text-ink-muted">{t('error.reference', { requestId })}</p>}
      <button
        type="button"
        className="rounded-md bg-brand-700 px-4 py-2 text-white"
        onClick={reset}
      >
        {t('retry')}
      </button>
    </main>
  );
}
