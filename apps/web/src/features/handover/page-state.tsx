import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';

/** What a page shows until its answer is there: loading, refused, not found, or failed. */
export function PageState({
  title,
  query,
  children,
}: {
  readonly title: string;
  readonly query: {
    readonly error: unknown;
    readonly isPending: boolean;
    readonly refetch: () => unknown;
  };
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('handover');
  const status = query.error instanceof ApiError ? query.error.status : undefined;
  if (status === 403 || status === 404) {
    return (
      <>
        <PageHeader title={title} />
        <EmptyState
          headingLevel={2}
          title={t(status === 403 ? 'noAccessTitle' : 'notFoundTitle')}
          description={t(status === 403 ? 'noAccessBody' : 'notFoundBody')}
        />
      </>
    );
  }
  return (
    <>
      {query.error !== null && (
        <ErrorState
          title={t('errorTitle')}
          error={query.error}
          onRetry={() => void query.refetch()}
          className="mb-4"
        />
      )}
      {query.isPending && <Skeleton />}
      {children}
    </>
  );
}
