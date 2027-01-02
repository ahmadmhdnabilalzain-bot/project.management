import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Skeleton } from '../../components/ui';
import type { ProjectScope } from '../../api/query-keys';
import type { Names } from './names';
import { PersonList } from './person-list';
import { useOnSite } from './queries';
import { usePresentRows } from './use-present-rows';

/** Who is on site now, newest arrival first, for the company that holds workers. */
export function OnSiteCard({
  scope,
  projectId,
  names,
}: {
  readonly scope: ProjectScope;
  readonly projectId: string;
  readonly names: Names;
}) {
  const { t } = useTranslation('attendance');
  const onSite = useOnSite(scope, projectId);
  const rows = usePresentRows(names);
  const people = onSite.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <Card title={t('onSite.title')}>
      {onSite.error && (
        <ErrorState
          title={t('errorTitle')}
          error={onSite.error}
          onRetry={() => void onSite.refetch()}
          className="mb-3"
        />
      )}
      {onSite.isPending && <Skeleton />}
      {onSite.data?.pages.some((page) => !page.complete) && (
        <p role="alert" className="mb-3 font-medium">
          {t('incompleteList')}
        </p>
      )}
      {onSite.data && people.length === 0 && <p className="text-text-muted">{t('onSite.empty')}</p>}
      {people.length > 0 && <PersonList label={t('onSite.title')} rows={rows(people)} />}
      {onSite.hasNextPage && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          isLoading={onSite.isFetchingNextPage}
          onClick={() => void onSite.fetchNextPage()}
        >
          {t('loadMore')}
        </Button>
      )}
    </Card>
  );
}
