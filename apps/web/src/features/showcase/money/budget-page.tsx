import { createChartFormatters } from '@pm/charts';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import { ChartSuspense, LazyLineChart } from '../../../components/widgets/lazy-charts';
import { Facts, Figures, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { claimViews, costForecast, developerMoney, variationViews } from './access';
import { companyName, useMoney } from './data';
import { moneyPage, useMoneyFormat } from './strings';

function Budget() {
  const { t, i18n } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const { budget, plan } = developerMoney(viewer, data);
  const forecast = costForecast(viewer, data);
  type Line = (typeof budget)[number];
  const total = (of: (line: Line) => number) => budget.reduce((sum, line) => sum + of(line), 0);
  const variations = variationViews(viewer, data).filter((v) => v.status === 'awaiting_owner');
  const toPay = claimViews(viewer, data).filter((claim) => claim.stage === 'certified');
  const amount = (key: string, header: string, of: (line: Line) => number) => ({
    key,
    header,
    align: 'end' as const,
    cell: (line: Line) => format.number(of(line)),
    sortBy: of,
  });

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={t('budget')}
        description={`${t('budgetHint')} ${t('amounts')} ${t('noVariationPrices')}`}
      />
      <Figures
        tiles={[
          { label: t('projectBudget'), value: format.number(total((l) => l.budget)) },
          { label: t('committedTotal'), value: format.number(total((l) => l.committed)) },
          {
            label: t('uncommitted'),
            value: format.number(total((l) => l.budget - l.committed)),
          },
          {
            label: t('contingency'),
            value: format.number(budget.find((l) => l.heading === 'Contingency')?.budget ?? 0),
          },
        ]}
      />
      {forecast && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">{t('forecast.title')}</h2>
          <Facts
            facts={(
              [
                'final',
                'underBudget',
                'contingencyLeft',
                'budget',
                'contracts',
                'appointments',
                'approved',
                'pending',
                'toSpend',
              ] as const
            ).map((key) => ({
              label: t(`forecast.${key}`),
              value: format.number(forecast[key]),
            }))}
          />
          <p className="text-sm text-text-muted">{t('forecast.hint')}</p>
        </section>
      )}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">{t('waitingForYou')}</h2>
        <ul className="flex flex-col divide-y divide-divider rounded-card border border-card-line bg-surface">
          {variations.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <RecordLink to={`money/variations/${v.id}`}>{v.number}</RecordLink>
              <bdi>{format.pick(v.title, v.title_ar)}</bdi>
              {v.money && (
                <span className="text-sm text-text-muted">
                  {t('quoted')}: {format.number(v.money.quoted)}
                </span>
              )}
              <span className="ms-auto">
                <StatusPill tone="warning">{t('awaitingYou')}</StatusPill>
              </span>
            </li>
          ))}
          {toPay.map((claim) => (
            <li key={claim.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <span className="font-medium">
                <bdi>{claim.number}</bdi>
              </span>
              <span>{companyName(claim.contractor)}</span>
              <span className="text-sm text-text-muted">
                {t('due')}: {format.date(claim.due)}
              </span>
              <span className="ms-auto">
                <StatusPill tone={claim.daysLate > 0 ? 'danger' : 'info'}>
                  {claim.daysLate > 0
                    ? t('lateBy', { number: format.number(claim.daysLate) })
                    : t('stages.certified')}
                </StatusPill>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">{t('paymentPlan')}</h2>
        <ChartSuspense loadingLabel={t('loadingChart')} aspectRatio={3}>
          <LazyLineChart
            caption={t('planCaption')}
            dir={i18n.dir()}
            aspectRatio={3}
            formatters={createChartFormatters({ locale: format.locale })}
            labels={{
              showTable: t('showTable'),
              hideTable: t('hideTable'),
              legend: t('legend'),
              xAxis: t('monthEnd'),
              noValue: t('noValue'),
            }}
            series={[
              {
                id: 'planned',
                label: t('planned'),
                points: plan.map((m) => ({ x: m.date, y: m.cumulative_aed / 1_000_000 })),
              },
            ]}
          />
        </ChartSuspense>
      </section>
      <h2 className="text-lg font-medium">{t('projectBudget')}</h2>
      <Register
        caption={t('budget')}
        rows={budget}
        getRowId={(line) => line.id}
        searchText={(line) => `${line.heading} ${line.heading_ar}`}
        columns={[
          {
            key: 'heading',
            header: t('heading'),
            cell: (l) =>
              l.contract ? (
                <RecordLink to={`money/contracts/${l.contract}`}>
                  {format.pick(l.heading, l.heading_ar)}
                </RecordLink>
              ) : (
                format.pick(l.heading, l.heading_ar)
              ),
            sortBy: (l) => l.heading,
          },
          amount('budget', t('budgetColumn'), (l) => l.budget),
          amount('committed', t('committed'), (l) => l.committed),
          amount('remaining', t('remaining'), (l) => l.budget - l.committed),
        ]}
      />
    </div>
  );
}

export const BudgetPage = moneyPage(Budget);
