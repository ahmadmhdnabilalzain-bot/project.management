import type { ProgressFigures, ProgressOverview } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '../../components/ui/class-names';
import { useFormatters } from '../../i18n/use-formatters';
import { Panel, PANEL_LINK } from './panel';

/** In the order they are read: certified is the headline, the rest stand beside it. */
const SERIES = [
  { id: 'certified', key: 'certifiedBp' },
  { id: 'claimed', key: 'claimedBp' },
  { id: 'planned', key: 'plannedBp' },
] as const satisfies readonly { id: string; key: keyof ProgressFigures }[];

/** The key of each series, as it is drawn: a solid block, a lighter one, a thin line. */
const MARK = {
  certified: 'h-3 w-3 rounded-sm bg-accent',
  claimed: 'h-3 w-3 rounded-sm bg-accent-line',
  planned: 'h-3.5 w-0.5 bg-ink',
} as const;

export function usePercent() {
  const format = useFormatters();
  return (basisPoints: number) =>
    format.number(basisPoints / 10_000, { style: 'percent', maximumFractionDigits: 1 });
}

/** True when the server gave any figure at all, for the project or one of its packages. */
export function hasProgress(overview: ProgressOverview): boolean {
  return [overview, ...overview.packages].some((node) =>
    SERIES.some(({ key }) => node[key] !== null),
  );
}

const share = (basisPoints: number) => `${String(Math.min(basisPoints, 10_000) / 100)}%`;

/** Certified solid, claimed going on from it, and the plan as a line across. The numbers say it. */
function Bar({ figures }: { readonly figures: ProgressFigures }) {
  const { certifiedBp, claimedBp, plannedBp } = figures;
  return (
    <span aria-hidden="true" data-bar className="relative block h-2.5 rounded-sm bg-surface-2">
      {claimedBp !== null && (
        <span
          className="absolute inset-y-0 start-0 rounded-sm bg-accent-line"
          style={{ inlineSize: share(claimedBp) }}
        />
      )}
      {certifiedBp !== null && (
        <span
          className="absolute inset-y-0 start-0 rounded-sm bg-accent"
          style={{ inlineSize: share(certifiedBp) }}
        />
      )}
      {plannedBp !== null && (
        <span
          className="absolute -inset-y-1 w-0.5 bg-ink"
          style={{ insetInlineStart: `calc(${share(plannedBp)} - 1px)` }}
        />
      )}
    </span>
  );
}

export function ProgressPanel({
  id,
  overview,
}: {
  readonly id: string;
  readonly overview: ProgressOverview;
}) {
  const { t, i18n } = useTranslation('overview');
  const format = useFormatters();
  const percent = usePercent();
  const [isTable, setTable] = useState(false);
  const asOf = format.date(new Date(`${overview.asOf}T00:00:00.000Z`));
  const nodes = [overview, ...overview.packages];
  // A series nobody has a figure for is not shown: an empty one reads as nothing done.
  const series = SERIES.filter(({ key }) => nodes.some((node) => node[key] !== null));
  const isArabic = i18n.resolvedLanguage === 'ar';
  const rows = [
    {
      id: 'total',
      name: t('wholeProject'),
      lang: undefined,
      node: overview as ProgressFigures,
    },
    // A name is shown as somebody wrote it: the Arabic one where the node has it.
    ...overview.packages.map((node) => ({
      id: node.wbsNodeId,
      ...(isArabic && node.nameAr
        ? { name: node.nameAr, lang: 'ar' }
        : { name: node.name, lang: 'en' }),
      node,
    })),
  ];

  return (
    <Panel
      id={id}
      title={t('progressTitle')}
      aside={
        <span className="flex flex-wrap items-center justify-end gap-x-4">
          <span className="text-sm text-text-muted">{t('asOf', { date: asOf })}</span>
          <button
            type="button"
            className={PANEL_LINK}
            onClick={() => {
              setTable((shown) => !shown);
            }}
          >
            {isTable ? t('chart.hideTable') : t('chart.showTable')}
          </button>
        </span>
      }
    >
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{t('chartCaption')}</caption>
        <thead>
          <tr className="text-text-muted">
            <th scope="col" className="px-4 pt-3 pb-1 text-start font-normal md:px-5">
              {t('chart.package')}
            </th>
            {!isTable && <td className="w-1/3 max-sm:hidden" />}
            {series.map(({ id: name }) => (
              <th
                key={name}
                scope="col"
                className="px-2 pt-3 pb-1 font-normal last:pe-4 md:last:pe-5"
              >
                <span className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                  {!isTable && (
                    <span aria-hidden="true" className={cx('max-sm:hidden', MARK[name])} />
                  )}
                  {t(`series.${name}`)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className={cx('border-t border-divider', row.id === 'total' && 'font-medium')}
            >
              <th
                scope="row"
                className={cx(
                  'px-4 py-0.5 text-start md:px-5',
                  row.id !== 'total' && 'font-normal',
                )}
              >
                <bdi lang={row.lang}>{row.name}</bdi>
              </th>
              {!isTable && (
                <td className="px-2 max-sm:hidden">
                  <Bar figures={row.node} />
                </td>
              )}
              {series.map(({ id: name, key }) => {
                const value = row.node[key];
                return (
                  <td key={name} className="px-2 text-end tabular-nums last:pe-4 md:last:pe-5">
                    {value === null ? (
                      <span className="text-text-muted">{t('chart.noValue')}</span>
                    ) : (
                      percent(value)
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
