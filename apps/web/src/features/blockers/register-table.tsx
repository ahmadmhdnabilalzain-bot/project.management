import type { BlockerDirectory, BlockerResponse } from '@pm/contracts';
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
import { daysSince, isLate, useNames, yourMove } from './names';
import { RECORD_PATH } from './paths';
import { PromiseBadge } from './promise-badge';
import { StatusBadge } from './status-badge';

interface RegisterTableProps {
  readonly projectId: string;
  readonly organisationId: string | null;
  readonly directory: BlockerDirectory | undefined;
  readonly rows: readonly BlockerResponse[];
  readonly isLoading: boolean;
  readonly empty: ReactNode;
  readonly footer: ReactNode;
}

/** Who holds up what, since when, and until when it is promised. A list on a phone. */
export function RegisterTable(props: RegisterTableProps) {
  const { projectId, organisationId, directory, rows, isLoading, empty, footer } = props;
  const { t } = useTranslation('blockers');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const format = useFormatters();
  const names = useNames(directory);
  const date = (value: string) => format.date(new Date(value));

  const reference = (row: BlockerResponse) => (
    <Link
      to={RECORD_PATH}
      params={{ projectId, blockerId: row.id }}
      className="inline-flex min-h-6 items-center font-medium whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{row.ref}</bdi>
    </Link>
  );
  const what = (row: BlockerResponse) => (
    <>
      <bdi className="block max-w-80">{names.title(row)}</bdi>
      <bdi className="block text-xs text-text-muted">{names.where(row)}</bdi>
    </>
  );
  // The yellow bar means one thing: this waits for the reader's company.
  const who = (row: BlockerResponse) => {
    const move = yourMove(row, organisationId);
    return (
      <span className={move ? 'block border-s-4 border-now ps-2' : 'block'}>
        <bdi>
          {t('register.who', {
            blocking: names.company(row.blockingOrgId),
            blocked: names.company(row.blockedOrgId),
          })}
        </bdi>
        {move && <span className="block text-xs text-now-text">{t(`yourMove.${move}`)}</span>}
      </span>
    );
  };
  const since = (row: BlockerResponse) => {
    const days = daysSince(row.createdAt);
    return (
      <span className="whitespace-nowrap" title={date(row.createdAt)}>
        {days === 0 ? t('register.today') : t('register.days', { count: days })}
      </span>
    );
  };
  const needed = (row: BlockerResponse) => (
    <span className="flex flex-wrap items-center gap-x-2 whitespace-nowrap">
      {date(row.neededBy)}
      {isLate(row) && <Badge tone="danger">{t('register.late')}</Badge>}
    </span>
  );
  const promised = (row: BlockerResponse) =>
    row.expectedClearDate === null ? (
      <span className="text-text-muted">{t('register.noPromise')}</span>
    ) : (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <span className="whitespace-nowrap">{date(row.expectedClearDate)}</span>
        <PromiseBadge blocker={row} />
      </span>
    );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="overflow-hidden rounded-card border border-card-line bg-surface">
        <ul aria-label={t('register.caption')}>
          {rows.map((row) => (
            <li key={row.id} className="border-b border-divider p-3 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {reference(row)}
                <StatusBadge status={row.status} />
              </div>
              {what(row)}
              {who(row)}
              <dl className="mt-1 flex flex-wrap gap-x-4 text-sm">
                <div className="flex gap-1">
                  <dt className="text-text-muted">{t('register.column.needed')}</dt>
                  <dd>{needed(row)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt className="text-text-muted">{t('register.column.promised')}</dt>
                  <dd>{promised(row)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        {footer && <div className="border-t border-divider p-3">{footer}</div>}
      </div>
    );
  }

  // On a tablet two columns cannot hold a sentence each: who holds up whom stands under what is
  // held up, the promise under the date it is needed, and the status under the number.
  const columns: readonly DataTableColumn<BlockerResponse>[] = [
    {
      key: 'ref',
      header: t('register.column.ref'),
      cell: (row) => (
        <>
          {reference(row)}
          <span className="block xl:hidden">
            <StatusBadge status={row.status} />
          </span>
        </>
      ),
    },
    {
      key: 'what',
      header: t('register.column.what'),
      cell: (row) => (
        <>
          {what(row)}
          <div className="mt-2 lg:hidden">{who(row)}</div>
        </>
      ),
    },
    { key: 'who', header: t('register.column.who'), className: 'max-lg:hidden', cell: who },
    { key: 'since', header: t('register.column.since'), className: 'max-lg:hidden', cell: since },
    {
      key: 'needed',
      header: t('register.column.needed'),
      cell: (row) => (
        <>
          {needed(row)}
          <span className="block text-xs text-text-muted lg:hidden">
            {t('register.column.promised')}: {promised(row)}
          </span>
        </>
      ),
    },
    {
      key: 'promised',
      header: t('register.column.promised'),
      className: 'max-lg:hidden',
      cell: promised,
    },
    {
      key: 'status',
      header: t('register.column.status'),
      className: 'max-xl:hidden',
      cell: (row) => <StatusBadge status={row.status} />,
    },
  ];
  return (
    <DataTable
      caption={t('register.caption')}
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
