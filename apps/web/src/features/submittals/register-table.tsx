import type { SubmittalResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  DataTable,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { RECORD_PATH } from './register-queue';
import { SubmittalStateBadge, useHolder, useSubmittalTitle } from './submittal-text';
import { DaysLeft } from './review-due';
import { isInOwnCheck, resubmissionDaysLeft, reviewDaysLeft, waitingOf } from './timing';

interface ResultsProps {
  readonly projectId: string;
  readonly rows: readonly SubmittalResponse[];
  readonly isLoading: boolean;
  readonly empty: ReactNode;
  readonly footer: ReactNode;
}

/** A table from tablet width up; on a phone a list with reference, state, title and holder. */
export function RegisterTable({ projectId, rows, isLoading, empty, footer }: ResultsProps) {
  const { t } = useTranslation('document-control');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const format = useFormatters();
  const title = useSubmittalTitle();
  const heldBy = useHolder();
  const now = new Date();
  const due = (row: SubmittalResponse) => {
    if (isInOwnCheck(row)) return <span>{t('submittals.review.ownCheck')}</span>;
    const left = reviewDaysLeft(row, now);
    if (left !== undefined && row.reviewDueOn !== null) {
      return (
        <span className="flex flex-wrap items-center gap-x-2 whitespace-nowrap">
          {format.date(new Date(row.reviewDueOn))}
          <DaysLeft days={left} />
        </span>
      );
    }
    const again = resubmissionDaysLeft(row, now);
    if (again !== undefined && row.resubmissionDueOn !== null) {
      return (
        <span className="flex flex-wrap items-center gap-x-2 whitespace-nowrap">
          {format.date(new Date(row.resubmissionDueOn))}
          <DaysLeft days={again} />
        </span>
      );
    }
    const wait = waitingOf(row, now);
    if (!wait) return null;
    if (wait.lateDays > 0) {
      return <Badge tone="danger">{t('submittals.lateBy', { count: wait.lateDays })}</Badge>;
    }
    return wait.due && <span className="whitespace-nowrap">{format.date(new Date(wait.due))}</span>;
  };
  const since = (row: SubmittalResponse) => {
    const wait = waitingOf(row, now);
    return (
      wait && (
        <span className="block text-sm whitespace-nowrap text-text-muted">
          {t('submittals.since', { date: format.date(new Date(wait.since)) })}
        </span>
      )
    );
  };

  const reference = (row: SubmittalResponse) => (
    <Link
      to={RECORD_PATH}
      params={{ projectId, submittalId: row.id }}
      className="inline-flex min-h-6 items-center font-medium whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      {row.ref === null ? t('submittals.noRef') : <bdi>{row.ref}</bdi>}
    </Link>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="overflow-hidden rounded-card border border-card-line bg-surface">
        <ul aria-label={t('submittals.tableCaption')}>
          {rows.map((row) => (
            <li key={row.id} className="border-b border-divider p-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {reference(row)}
                <SubmittalStateBadge state={row.state} outcomeCode={row.outcomeCode} />
              </div>
              <p>
                <bdi>{title(row)}</bdi>
              </p>
              <p className="text-sm text-text-muted">
                <bdi>{heldBy(row)}</bdi>
              </p>
              {since(row)}
              {due(row)}
            </li>
          ))}
        </ul>
        {footer && <div className="border-t border-divider p-3">{footer}</div>}
      </div>
    );
  }

  const columns: readonly DataTableColumn<SubmittalResponse>[] = [
    { key: 'ref', header: t('submittals.column.ref'), cell: reference },
    {
      key: 'title',
      header: t('submittals.column.title'),
      cell: (row) => <bdi className="block min-w-48">{title(row)}</bdi>,
    },
    {
      key: 'kind',
      header: t('submittals.column.kind'),
      cell: (row) => <span className="whitespace-nowrap">{t(`submittals.kind.${row.kind}`)}</span>,
    },
    {
      key: 'state',
      header: t('submittals.column.state'),
      cell: (row) => <SubmittalStateBadge state={row.state} outcomeCode={row.outcomeCode} />,
    },
    {
      key: 'heldBy',
      header: t('submittals.column.heldBy'),
      cell: (row) => (
        <>
          <bdi>{heldBy(row)}</bdi>
          {since(row)}
        </>
      ),
    },
    { key: 'due', header: t('submittals.column.due'), cell: due },
    {
      key: 'updated',
      header: t('submittals.column.updated'),
      align: 'end',
      cell: (row) => (
        <span className="whitespace-nowrap">{format.date(new Date(row.updatedAt))}</span>
      ),
    },
  ];
  return (
    <DataTable
      caption={t('submittals.tableCaption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      isLoading={isLoading}
      emptyState={empty}
      footer={footer}
    />
  );
}
