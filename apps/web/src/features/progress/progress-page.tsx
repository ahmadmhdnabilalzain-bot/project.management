import './locale-types';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { buttonStyles, EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { Curve } from './curve';
import { Nodes } from './nodes';
import { Oversight } from './oversight';
import { useProgressOverview } from './queries';
import { isRefusal } from './refusal';
import { Summary } from './summary';

/** Planned against real progress, measured from claimed and certified work (M04-6b). */
export function ProgressPage() {
  const { t } = useTranslation('progress');
  useDocumentTitle(t('title'));
  // Asking without the right would only show a failure with a button that cannot help.
  if (useCan()('progress:view')) return <Progress />;
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <EmptyState title={t('notAllowed')} />
    </>
  );
}

function Progress() {
  const { t } = useTranslation('progress');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const overview = useProgressOverview(user, projectId);
  const can = useCan();

  const header = (
    <PageHeader
      title={t('title')}
      description={t('description')}
      actions={
        can('schedule:import') && (
          <Link
            to="/projects/$projectId/progress/import"
            params={{ projectId }}
            className={buttonStyles('secondary')}
          >
            {t('import.load')}
          </Link>
        )
      }
    />
  );
  // A role limited to a trade or area, and a second main contractor, have no totals of the whole
  // project. Their own work and alerts are still here, and alert notices link to this page.
  if (!overview.data && isRefusal(overview.error)) {
    return (
      <>
        {header}
        <p className="mb-4 text-text-muted">{t('totalsNotAvailable')}</p>
        <Oversight user={user} projectId={projectId} />
        <Nodes user={user} projectId={projectId} />
      </>
    );
  }
  if (!overview.data) {
    return (
      <>
        {header}
        {overview.error ? (
          <ErrorState
            title={t('failed')}
            error={overview.error}
            onRetry={() => void overview.refetch()}
          />
        ) : (
          <Skeleton />
        )}
      </>
    );
  }

  // Without weights there is no share to add up: an empty curve would read as nothing done. The
  // dates, the alerts and the work itself are on record and do not wait for them.
  if (overview.data.weightSetVersion === null) {
    return (
      <>
        {header}
        <EmptyState title={t('noWeights.title')} description={t('noWeights.body')} />
        <Oversight user={user} projectId={projectId} />
        <Nodes user={user} projectId={projectId} />
      </>
    );
  }

  return (
    <>
      {header}
      {overview.data.baselineVersion === null && (
        <p className="mb-4 text-text-muted">{t('noBaseline')}</p>
      )}
      <Summary overview={overview.data} />
      <Oversight user={user} projectId={projectId} />
      <Curve user={user} projectId={projectId} overview={overview.data} />
      <Nodes user={user} projectId={projectId} />
    </>
  );
}
