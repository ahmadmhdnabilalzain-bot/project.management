import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, Button, EmptyState, ErrorState, Skeleton } from '../../components/ui';
import { useCompanyName } from '../hse/permit-names';
import { useNames } from '../quality/names';
import { useSlotTime } from '../quality/slot-time';
import { INCIDENT_PATH, STATUS_TONE } from './incident-names';
import type { useIncidentList } from './incident-queries';

/** The list, with its loading, failed and empty states. */
export function IncidentList({
  projectId,
  list,
  isFiltered,
}: {
  readonly projectId: string;
  readonly list: ReturnType<typeof useIncidentList>;
  readonly isFiltered: boolean;
}) {
  const { t } = useTranslation('incidents');
  const slotTime = useSlotTime();
  const companyName = useCompanyName();
  const { path } = useNames();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('list.loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={2}
        />
      )}
      {list.data && rows.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(isFiltered ? 'list.noMatch' : 'list.emptyTitle')}
          {...(isFiltered ? {} : { description: t('list.emptyBody') })}
        />
      )}
      {rows.length > 0 && (
        <ul aria-label={t('title')} className="rounded-card border border-card-line bg-surface">
          {rows.map((row) => (
            <li
              key={row.id}
              className="grid gap-x-4 gap-y-1 border-b border-divider p-3 last:border-b-0 lg:grid-cols-[13rem_1fr_16rem]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-start">
                <Link
                  to={INCIDENT_PATH}
                  params={{ projectId, incidentId: row.id }}
                  className="inline-flex min-h-11 items-center font-medium text-accent-text underline"
                >
                  <bdi>{row.ref}</bdi>
                </Link>
                <Badge tone={STATUS_TONE[row.status]}>{t(`state.${row.status}`)}</Badge>
              </div>
              <div className="min-w-0">
                <p className="break-words" dir="auto">
                  {row.sharedSummary}
                </p>
                <p className="text-sm break-words text-text-muted">
                  <bdi>{companyName(row.ownerName)}</bdi>
                </p>
              </div>
              <div className="text-sm break-words text-text-muted">
                <p>{slotTime(row.occurredAt)}</p>
                <p>
                  <bdi>{path(row.location)}</bdi>
                </p>
                {row.workStopped && row.workResumedAt === null && (
                  <p className="font-medium text-text">{t('list.workStopped')}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          className="mt-3"
          variant="secondary"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('list.more')}
        </Button>
      )}
    </>
  );
}
