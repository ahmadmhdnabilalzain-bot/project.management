import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useApiStatus } from './use-api-status';

export function StatusPage() {
  const { t } = useTranslation('status');
  const formatters = useFormatters();
  useDocumentTitle(t('title'));
  const query = useApiStatus();

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button
            variant="secondary"
            isLoading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t('refresh')}
          </Button>
        }
      />

      <div className="flex max-w-md flex-col gap-4">
        {query.isPending && (
          <div role="status" className="flex flex-col gap-3">
            <span className="sr-only">{t('state.loading')}</span>
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
          </div>
        )}

        {query.isError && (
          <ErrorState title={t('error.title')} description={t('error.body')} error={query.error}>
            {query.error instanceof ApiError && (
              <p className="text-sm">{t('error.code', { code: query.error.code })}</p>
            )}
          </ErrorState>
        )}

        {query.isSuccess && (
          <Card>
            <dl className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-3">
              <dt>{t('liveness')}</dt>
              <dd>
                <Badge tone="success">{t('state.ok')}</Badge>
              </dd>
              <dt>{t('readiness')}</dt>
              <dd>
                {query.data.readiness.status === 'ready' ? (
                  <Badge tone="success">{t('state.ready')}</Badge>
                ) : (
                  <Badge tone="danger">{t('state.notReady')}</Badge>
                )}
              </dd>
              <dt>{t('database')}</dt>
              <dd>
                {query.data.readiness.checks.database === 'up' ? (
                  <Badge tone="success">{t('state.up')}</Badge>
                ) : (
                  <Badge tone="danger">{t('state.down')}</Badge>
                )}
              </dd>
            </dl>
          </Card>
        )}

        {query.isSuccess && (
          <p className="text-sm text-text-muted">
            {t('lastChecked', { time: formatters.dateTime(query.dataUpdatedAt) })}
          </p>
        )}
      </div>
    </>
  );
}
