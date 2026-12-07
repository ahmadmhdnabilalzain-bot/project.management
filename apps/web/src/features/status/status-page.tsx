import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useApiStatus } from './use-api-status';

export function StatusPage() {
  const { t } = useTranslation('status');
  const formatters = useFormatters();
  useDocumentTitle(t('title'));
  const query = useApiStatus();

  return (
    <section aria-labelledby="status-title" className="flex flex-col gap-4">
      <h1 id="status-title" className="text-2xl font-semibold">
        {t('title')}
      </h1>
      <p className="text-ink-muted">{t('intro')}</p>

      {query.isPending && <p role="status">{t('state.loading')}</p>}

      {query.isError && (
        <div role="alert" className="rounded-md border border-danger-700 bg-danger-50 p-4">
          <h2 className="font-semibold">{t('error.title')}</h2>
          <p>{t('error.body')}</p>
          {query.error instanceof ApiError && (
            <p className="mt-2 text-sm">
              <span>{t('error.code', { code: query.error.code })}</span>
              {query.error.requestId && (
                <span className="ms-4">
                  {t('error.reference', { requestId: query.error.requestId })}
                </span>
              )}
            </p>
          )}
        </div>
      )}

      {query.isSuccess && (
        <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-2 rounded-md border border-line p-4">
          <dt>{t('liveness')}</dt>
          <dd className="font-medium">{t('state.ok')}</dd>
          <dt>{t('readiness')}</dt>
          <dd className="font-medium">
            {query.data.readiness.status === 'ready' ? t('state.ready') : t('state.notReady')}
          </dd>
          <dt>{t('database')}</dt>
          <dd className="font-medium">
            {query.data.readiness.checks.database === 'up' ? t('state.up') : t('state.down')}
          </dd>
        </dl>
      )}

      <div className="flex items-center gap-4">
        <button
          type="button"
          className="rounded-md border border-line px-3 py-1.5 hover:bg-surface-muted disabled:opacity-60"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t('refresh')}
        </button>
        {query.isSuccess && (
          <p className="text-sm text-ink-muted">
            {t('lastChecked', { time: formatters.dateTime(query.dataUpdatedAt) })}
          </p>
        )}
      </div>
    </section>
  );
}
