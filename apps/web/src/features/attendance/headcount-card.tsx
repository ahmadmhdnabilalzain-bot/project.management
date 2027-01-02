import type { Headcount } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Card, DataTable, type DataTableColumn } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { Names } from './names';

type Line = Headcount['companies'][number] | NonNullable<Headcount['others']>;

const isCompany = (line: Line): line is Headcount['companies'][number] => 'organisationId' in line;

/** Counts by company, for every party. A number that may not be shown is said so, never zero. */
export function HeadcountCard({
  headcount,
  names,
}: {
  readonly headcount: Headcount;
  readonly names: Names;
}) {
  const { t } = useTranslation('attendance');
  const format = useFormatters();
  const number = (value: number | null) =>
    value === null ? (
      <span className="text-text-muted">{t('headcount.hidden')}</span>
    ) : (
      format.number(value)
    );
  const rows: readonly Line[] = [
    ...headcount.companies,
    ...(headcount.others ? [headcount.others] : []),
  ];
  const columns: readonly DataTableColumn<Line>[] = [
    {
      key: 'company',
      header: t('headcount.company'),
      cell: (line) =>
        isCompany(line) ? (
          <>
            <bdi className="block">{names.company(line.organisationId)}</bdi>
            <span className="block text-xs text-text-muted">
              {line.trades
                .map(
                  (trade) =>
                    `${names.trade(trade.tradeCode)}\u00a0${format.number(trade.deployed)}`,
                )
                .join(' · ')}
            </span>
          </>
        ) : (
          t('headcount.others')
        ),
    },
    {
      key: 'deployed',
      header: t('headcount.deployed'),
      cell: (line) => format.number(line.deployed),
    },
    { key: 'onSite', header: t('headcount.onSite'), cell: (line) => number(line.onSiteNow) },
    { key: 'today', header: t('headcount.today'), cell: (line) => number(line.presentToday) },
  ];
  const total = headcount.total;

  return (
    <Card title={t('headcount.title')}>
      <dl className="mb-4 grid grid-cols-3 gap-3">
        {(
          [
            ['deployed', total.deployed],
            ['onSite', total.onSiteNow],
            ['today', total.presentToday],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="flex flex-col-reverse justify-end">
            <dt className="text-sm text-text-muted">{t(`headcount.${key}`)}</dt>
            {/* A figure is large; the words for a hidden one are not, or a phone cannot hold them. */}
            <dd className={value === null ? 'text-base' : 'text-2xl font-semibold'}>
              {number(value)}
            </dd>
          </div>
        ))}
      </dl>
      {headcount.own.presentToday > 0 && (
        <p className="mb-3 text-sm">
          {t('headcount.own', {
            onSite: format.number(headcount.own.onSiteNow),
            today: format.number(headcount.own.presentToday),
          })}
        </p>
      )}
      {rows.length > 0 && (
        <DataTable
          caption={t('headcount.caption')}
          isCaptionHidden
          hasStickyFirstColumn
          columns={columns}
          rows={rows}
          getRowId={(line) => (isCompany(line) ? line.organisationId : 'others')}
        />
      )}
      <p className="mt-3 text-sm text-text-muted">
        {t('headcount.asOf', { time: format.time(new Date(headcount.asOf)) })}
        {headcount.presenceIncomplete && ` ${t('headcount.smallHidden')}`}
        {headcount.incomplete && ` ${t('headcount.incomplete')}`}
      </p>
    </Card>
  );
}
