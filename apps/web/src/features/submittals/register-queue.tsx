import type { SubmittalResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { isInOwnCheck, waitingOf } from './timing';
import { SubmittalStateBadge, useSubmittalTitle } from './submittal-text';

export const RECORD_PATH = '/projects/$projectId/document-control/submittals/$submittalId';

interface QueueProps {
  readonly projectId: string;
  /** Longest waiting first. */
  readonly rows: readonly SubmittalResponse[];
  readonly organisationId: string | null;
  readonly now: Date;
}

/**
 * What waits for the caller's company, as a queue to work down: how long each has waited stands
 * first, and a late one is marked at its edge, in words as well as in colour.
 */
export function WaitingQueue({ projectId, rows, organisationId, now }: QueueProps) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const title = useSubmittalTitle();
  const date = (iso: string) => format.date(new Date(iso));
  const timed = rows.map((row) => ({ row, wait: waitingOf(row, now, organisationId) }));
  const late = timed.filter(({ wait }) => (wait?.lateDays ?? 0) > 0).length;
  const oldest = Math.max(0, ...timed.map(({ wait }) => wait?.days ?? 0));
  const figures = [
    { label: t('submittals.summary.waiting'), value: format.number(rows.length), isAlert: false },
    { label: t('submittals.summary.late'), value: format.number(late), isAlert: late > 0 },
    {
      label: t('submittals.summary.oldest'),
      value: t('submittals.days', { count: oldest }),
      isAlert: false,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-3 gap-2 sm:gap-4">
        {figures.map((figure) => (
          <div
            key={figure.label}
            className={`flex flex-col-reverse justify-end rounded-card border px-3 py-2 sm:px-4 sm:py-3 ${
              figure.isAlert
                ? 'border-critical-line bg-critical-tint'
                : 'border-card-line bg-surface'
            }`}
          >
            <dt className="text-sm text-text-muted">{figure.label}</dt>
            <dd
              className={`text-xl font-medium sm:text-2xl ${figure.isAlert ? 'text-critical' : 'text-ink'}`}
            >
              {figure.value}
            </dd>
          </div>
        ))}
      </dl>
      <ol
        aria-label={t('submittals.tableCaption')}
        className="overflow-hidden rounded-card border border-card-line bg-surface shadow-elev-1"
      >
        {timed.map(({ row, wait }) => (
          <li
            key={row.id}
            className={`grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 border-b border-divider border-s-4 p-3 last:border-b-0 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:gap-x-4 sm:p-4 ${
              (wait?.lateDays ?? 0) > 0 ? 'border-s-critical' : 'border-s-transparent'
            }`}
          >
            <p className="row-span-2 flex flex-col items-start sm:row-span-1">
              {wait && (
                <>
                  <span className="text-2xl font-medium text-ink">{format.number(wait.days)}</span>
                  <span className="text-xs text-text-muted">
                    {t('submittals.daysUnit', { count: wait.days })}
                  </span>
                </>
              )}
            </p>
            <div className="flex min-w-0 flex-col gap-1">
              <Link
                to={RECORD_PATH}
                params={{ projectId, submittalId: row.id }}
                className="inline-flex min-h-6 items-center self-start font-medium text-accent-text underline-offset-4 hover:underline max-md:min-h-11 max-md:underline"
              >
                <bdi>{title(row)}</bdi>
              </Link>
              <p className="text-sm text-text-muted">
                <bdi>{row.ref ?? t('submittals.noRef')}</bdi>
                {' · '}
                {t(`submittals.kind.${row.kind}`)}
                {' · '}
                <bdi>{row.ownerOrganisationName}</bdi>
              </p>
              {wait && (
                <p className="text-sm">
                  {t('submittals.waitingSince', { date: date(wait.since) })}
                </p>
              )}
            </div>
            <div className="col-start-2 mt-2 flex flex-wrap items-center gap-2 sm:col-start-3 sm:mt-0 sm:flex-col sm:items-end">
              {wait && wait.lateDays > 0 ? (
                <Badge tone="danger">{t('submittals.lateBy', { count: wait.lateDays })}</Badge>
              ) : (
                <SubmittalStateBadge state={row.state} outcomeCode={row.outcomeCode} />
              )}
              {isInOwnCheck(row) && (
                <span className="text-sm text-text-muted">{t('submittals.review.ownCheck')}</span>
              )}
              {wait?.due && !isInOwnCheck(row) && (
                <span className="text-sm text-text-muted">
                  {t('submittals.dueOn', { date: date(wait.due) })}
                </span>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
