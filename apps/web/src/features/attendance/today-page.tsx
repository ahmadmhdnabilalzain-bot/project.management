import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { buttonStyles, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { HeadcountCard } from './headcount-card';
import { useNames } from './names';
import { OnSiteCard } from './on-site-card';
import { DAY_PATH, DEVICES_PATH, MUSTER_PATH, REVIEW_PATH } from './paths';
import { ATTENDANCE_PERMISSIONS } from './permissions';
import { useHeadcount } from './queries';

/** Today on site: counts for every party, and names for the company that holds the workers. */
export function TodayPage() {
  const { t } = useTranslation('attendance');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const headcount = useHeadcount(user, projectId);
  const names = useNames(headcount.data);
  const holdsNames = can(ATTENDANCE_PERMISSIONS.events);

  return (
    <>
      <PageHeader
        title={t('title')}
        actions={
          holdsNames && (
            <>
              <Link to={MUSTER_PATH} params={{ projectId }} className={buttonStyles('primary')}>
                {t('muster.title')}
              </Link>
              <Link to={DAY_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
                {t('day.title')}
              </Link>
              {can(ATTENDANCE_PERMISSIONS.review) && (
                <Link to={REVIEW_PATH} params={{ projectId }} className={buttonStyles('secondary')}>
                  {t('review.title')}
                </Link>
              )}
              {can(ATTENDANCE_PERMISSIONS.devices) && (
                <Link
                  to={DEVICES_PATH}
                  params={{ projectId }}
                  className={buttonStyles('secondary')}
                >
                  {t('devices.title')}
                </Link>
              )}
            </>
          )
        }
      />
      {headcount.error && (
        <ErrorState
          title={t('errorTitle')}
          error={headcount.error}
          onRetry={() => void headcount.refetch()}
          className="mb-4"
        />
      )}
      {headcount.isPending && <Skeleton />}
      {headcount.data && <HeadcountCard headcount={headcount.data} names={names} />}
      {holdsNames && <OnSiteCard scope={user} projectId={projectId} names={names} />}
    </>
  );
}
