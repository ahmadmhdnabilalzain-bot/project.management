import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ActionRow } from './action-row';
import { useActionList } from './actions-queries';
import { Checkbox } from './checkbox';
import { MEETINGS_PATH } from './paths';

/** Every action the caller's company was given, earliest due date first. */
export function ActionsPage() {
  const { t } = useTranslation('meetings');
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const [isAll, setAll] = useState(false);
  const list = useActionList(user, projectId, !isAll);
  useDocumentTitle(t('actions.title'));
  const items = list.data?.pages.flatMap((page) => page.items);

  if (list.error instanceof ApiError && list.error.status === 403) {
    return <EmptyState title={t('actions.closed')} />;
  }

  return (
    <>
      <PageHeader
        title={t('actions.title')}
        breadcrumbs={[
          { label: t('title'), to: MEETINGS_PATH.replace('$projectId', projectId) },
          { label: t('actions.title') },
        ]}
      />
      <div className="max-w-3xl">
        <Checkbox label={t('actions.showAccepted')} isChecked={isAll} onChange={setAll} />
        {list.error && (
          <ErrorState
            title={t('errorTitle')}
            error={list.error}
            onRetry={() => void list.refetch()}
          />
        )}
        {!items && !list.error && <Skeleton />}
        {items?.length === 0 && <EmptyState title={t('actions.none')} />}
        <ul>
          {items?.map((action) => (
            <ActionRow key={action.id} projectId={projectId} action={action} />
          ))}
        </ul>
        {list.hasNextPage && (
          <Button
            variant="secondary"
            isLoading={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {t('actions.more')}
          </Button>
        )}
      </div>
    </>
  );
}
