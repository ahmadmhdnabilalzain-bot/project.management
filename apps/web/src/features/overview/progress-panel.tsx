import type { ProgressFigures, ProgressOverview } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ChartSuspense, LazyBarChart } from '../../components/widgets';
import { useFormatters } from '../../i18n/use-formatters';
import { directionOf, isLanguage } from '../../i18n/resources';
import { Panel } from './panel';

/** In the order they are read: certified is the headline, the rest stand beside it. */
const SERIES = [
  { id: 'certified', key: 'certifiedBp' },
  { id: 'claimed', key: 'claimedBp' },
  { id: 'planned', key: 'plannedBp' },
] as const satisfies readonly { id: string; key: keyof ProgressFigures }[];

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
  const dir = directionOf(isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'en');
  const asOf = format.date(new Date(`${overview.asOf}T00:00:00.000Z`));
  // A series nobody has a figure for is not drawn: an empty one reads as nothing done.
  const series = SERIES.filter(({ key }) => overview.packages.some((node) => node[key] !== null));
  const total = SERIES.flatMap(({ id: name, key }) => {
    const value = overview[key];
    return value === null ? [] : [{ name, value }];
  });
  const day = (epochMs: number) => format.date(epochMs);

  return (
    <Panel
      id={id}
      title={t('progressTitle')}
      aside={<span className="text-sm text-text-muted">{t('asOf', { date: asOf })}</span>}
    >
      <div className="flex flex-col gap-4 px-4 py-4 md:px-5">
        {total.length > 0 && (
          <dl className="flex flex-wrap gap-x-10 gap-y-2">
            {total.map(({ name, value }) => (
              <div key={name}>
                <dt className="text-sm text-text-muted">{t(`series.${name}`)}</dt>
                <dd className="text-xl font-medium tabular-nums text-ink">{percent(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {series.length > 0 && (
          <ChartSuspense loadingLabel={t('loading')} aspectRatio={2.4}>
            <LazyBarChart
              caption={t('chartCaption')}
              dir={dir}
              labels={{
                showTable: t('chart.showTable'),
                hideTable: t('chart.hideTable'),
                legend: t('chart.legend'),
                xAxis: t('chart.package'),
                noValue: t('chart.noValue'),
              }}
              formatters={{
                number: (value, options) => format.number(value, options),
                axisDate: day,
                fullDate: day,
              }}
              formatValue={percent}
              categories={overview.packages.map((node) => ({
                id: node.wbsNodeId,
                label: node.name,
              }))}
              series={series.map(({ id: name, key }) => ({
                id: name,
                label: t(`series.${name}`),
                values: overview.packages.map((node) => node[key]),
              }))}
            />
          </ChartSuspense>
        )}
      </div>
    </Panel>
  );
}
