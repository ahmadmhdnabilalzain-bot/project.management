import type { ProgressOverview, ProgressSeries } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, ErrorState, Select, Skeleton } from '../../components/ui';
import { ChartSuspense, LazySCurveChart } from '../../components/widgets/lazy-charts';
import type { ProjectScope } from '../../api/query-keys';
import { useFormatters } from '../../i18n/use-formatters';
import { written } from './format';
import { useProgressSeries } from './queries';

const ASPECT = 2.6;

/** The chart wants percentages; a week with no figure stays empty, never zero. */
const percent = (bp: number | null) => (bp === null ? null : bp / 100);

function Chart({ series }: { readonly series: ProgressSeries }) {
  const { t, i18n } = useTranslation('progress');
  const format = useFormatters();
  const day = (locale: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(format.locale, { ...locale, timeZone: 'UTC' });
  const axis = day({ day: 'numeric', month: 'short', year: '2-digit' });
  const full = day({ dateStyle: 'medium' });
  return (
    <ChartSuspense loadingLabel={t('curve.loading')} aspectRatio={ASPECT}>
      <LazySCurveChart
        dir={i18n.dir()}
        aspectRatio={ASPECT}
        formatters={{
          number: (value, options) => new Intl.NumberFormat(format.locale, options).format(value),
          axisDate: (epochMs) => axis.format(epochMs),
          fullDate: (epochMs) => full.format(epochMs),
        }}
        labels={{
          showTable: t('curve.showTable'),
          hideTable: t('curve.hideTable'),
          legend: t('curve.legend'),
          xAxis: t('curve.week'),
          noValue: t('noValue'),
          planned: t('figure.planned'),
          actual: t('figure.claimed'),
          certified: t('figure.certified'),
          forecast: t('curve.forecast'),
          today: t('curve.today'),
        }}
        caption={t('curve.caption')}
        today={series.dataDate}
        points={series.weeks.map((week) => ({
          date: week.weekEnding,
          planned: percent(week.plannedBp),
          actual: percent(week.claimedBp),
          certified: percent(week.certifiedBp),
        }))}
      />
    </ChartSuspense>
  );
}

export function Curve({
  user,
  projectId,
  overview,
}: {
  readonly user: ProjectScope;
  readonly projectId: string;
  readonly overview: ProgressOverview;
}) {
  const { t, i18n } = useTranslation('progress');
  const isArabic = i18n.resolvedLanguage === 'ar';
  const [code, setCode] = useState<string | null>(null);
  const series = useProgressSeries(user, projectId, code);
  return (
    <Card title={t('curve.title')} className="mb-6">
      <Select
        label={t('curve.scope')}
        className="mb-3 max-w-sm"
        value={code ?? ''}
        placeholder={t('wholeProject')}
        options={overview.packages.map((node) => ({
          value: node.code,
          label: `${node.code} ${written(node, isArabic).text}`,
        }))}
        onChange={(event) => {
          setCode(event.target.value || null);
        }}
      />
      {series.data ? (
        series.data.weeks.length === 0 ? (
          <p className="text-text-muted">{t('curve.empty')}</p>
        ) : (
          <Chart series={series.data} />
        )
      ) : series.error ? (
        <ErrorState
          title={t('curve.failed')}
          error={series.error}
          onRetry={() => void series.refetch()}
        />
      ) : (
        <Skeleton />
      )}
    </Card>
  );
}
