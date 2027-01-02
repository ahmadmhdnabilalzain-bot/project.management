import type { ReviewEntry } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { DecideDialog, type Decision } from './decide-dialog';
import { useNames } from './names';
import { TODAY_PATH } from './paths';
import { ATTENDANCE_PERMISSIONS } from './permissions';
import { useHeadcount, useReviewQueue } from './queries';

/** Entries typed by hand that wait for a second person, oldest first. */
export function ReviewPage() {
  const { t } = useTranslation('attendance');
  useDocumentTitle(t('review.title'));
  const format = useFormatters();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const names = useNames(useHeadcount(user, projectId).data);
  const queue = useReviewQueue(user, projectId);
  const [open, setOpen] = useState<{ entry: ReviewEntry; decision: Decision }>();
  const entries = queue.data?.pages.flatMap((page) => page.data);

  const who = (entry: ReviewEntry) => entry.person?.fullName ?? t('names.unnamed');
  const what = (entry: ReviewEntry) =>
    t(`review.${entry.direction}`, { time: format.dateTime(new Date(entry.deviceTime)) });

  return (
    <>
      <PageHeader
        title={t('review.title')}
        description={t('review.intro')}
        breadcrumbs={[
          { label: t('title'), to: TODAY_PATH.replace('$projectId', projectId) },
          { label: t('review.title') },
        ]}
      />
      {queue.error && (
        <ErrorState
          title={t('errorTitle')}
          error={queue.error}
          onRetry={() => void queue.refetch()}
          className="mb-4"
        />
      )}
      {queue.isPending && <Skeleton />}
      {entries?.length === 0 && <p className="text-text-muted">{t('review.none')}</p>}
      {entries && entries.length > 0 && (
        <ul
          aria-label={t('review.title')}
          className="divide-y divide-divider border-y border-divider"
        >
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex flex-col">
                <bdi className="self-start font-medium">{who(entry)}</bdi>
                <span className="flex flex-wrap gap-x-3 text-sm text-text-muted">
                  <bdi>{names.company(entry.employerOrganisationId)}</bdi>
                  <bdi>{what(entry)}</bdi>
                  {entry.entryReason && <bdi>{t(`review.entryReason.${entry.entryReason}`)}</bdi>}
                </span>
                {entry.typedByYou && <span className="text-sm">{t('review.ownEntry')}</span>}
              </div>
              {can(ATTENDANCE_PERMISSIONS.decide) && !entry.typedByYou && (
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    aria-label={t('review.rejected.of', { name: who(entry) })}
                    onClick={() => {
                      setOpen({ entry, decision: 'rejected' });
                    }}
                  >
                    {t('review.rejected.send')}
                  </Button>
                  <Button
                    aria-label={t('review.confirmed.of', { name: who(entry) })}
                    onClick={() => {
                      setOpen({ entry, decision: 'confirmed' });
                    }}
                  >
                    {t('review.confirmed.send')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {queue.hasNextPage && (
        <Button
          variant="secondary"
          className="mt-3"
          isLoading={queue.isFetchingNextPage}
          onClick={() => void queue.fetchNextPage()}
        >
          {t('loadMore')}
        </Button>
      )}
      {open && (
        <DecideDialog
          projectId={projectId}
          entry={open.entry}
          decision={open.decision}
          summary={`${who(open.entry)}, ${what(open.entry)}`}
          onClose={() => {
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}
