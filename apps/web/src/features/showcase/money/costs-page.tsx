import { createChartFormatters } from '@pm/charts';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../components/ui/skeleton';
import { ChartSuspense, LazyLineChart } from '../../../components/widgets/lazy-charts';
import { Figures, Register, ShowcaseHeader } from '../ui';
import { useViewer } from '../viewer';
import { ownMoney } from './access';
import { useMoney, type CostLine } from './data';
import { moneyPage, useMoneyFormat } from './strings';

export const committed = (line: CostLine): number =>
  line.subcontract_aed + line.orders_aed + line.direct_aed;

function Costs() {
  const { t, i18n } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const viewer = useViewer();
  const data = useMoney(viewer);
  if (!viewer || !data) return <Skeleton />;
  const { costLines, cashFlow } = ownMoney(viewer, data);
  const total = (of: (line: CostLine) => number) => costLines.reduce((sum, l) => sum + of(l), 0);
  const budget = total((l) => l.budget_aed);
  const packages = [...new Set(costLines.map((l) => l.package))];
  const amount = (key: string, header: string, of: (line: CostLine) => number) => ({
    key,
    header,
    align: 'end' as const,
    cell: (line: CostLine) => format.number(of(line)),
    sortBy: of,
  });
  const inMillions = (value: number) => value / 1_000_000;

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('costs')} description={`${t('costsHint')} ${t('amounts')}`} />
      <Figures
        tiles={[
          { label: t('contractSum'), value: format.number(budget) },
          { label: t('committedTotal'), value: format.number(total(committed)) },
          { label: t('certifiedTotal'), value: format.number(total((l) => l.certified_aed)) },
          { label: t('remainingTotal'), value: format.number(budget - total(committed)) },
        ]}
      />
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">{t('cashFlow')}</h2>
        <ChartSuspense loadingLabel={t('loadingChart')} aspectRatio={3}>
          <LazyLineChart
            caption={t('cashCaption')}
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
                points: cashFlow.map((m) => ({ x: m.date, y: inMillions(m.planned_aed) })),
              },
              {
                id: 'actual',
                label: t('actual'),
                points: cashFlow.map((m) => ({
                  x: m.date,
                  y: m.actual_aed === null ? null : inMillions(m.actual_aed),
                })),
              },
            ]}
          />
        </ChartSuspense>
      </section>
      <h2 className="text-lg font-medium">{t('lines')}</h2>
      <Register
        caption={t('lines')}
        rows={costLines}
        getRowId={(line) => line.id}
        searchText={(line) => `${line.package} ${line.item} ${line.package_ar} ${line.item_ar}`}
        filters={[
          {
            key: 'package',
            label: t('package'),
            options: packages.map((value) => ({
              value,
              label: format.pick(
                value,
                costLines.find((l) => l.package === value)?.package_ar ?? value,
              ),
            })),
            valueOf: (line) => line.package,
          },
        ]}
        columns={[
          {
            key: 'item',
            header: t('item'),
            cell: (l) => format.pick(l.item, l.item_ar),
            sortBy: (l) => l.item,
          },
          {
            key: 'package',
            header: t('package'),
            cell: (l) => format.pick(l.package, l.package_ar),
            sortBy: (l) => l.package,
          },
          amount('budget', t('budgetColumn'), (l) => l.budget_aed),
          amount('committed', t('committed'), committed),
          amount('certified', t('certifiedColumn'), (l) => l.certified_aed),
          amount('remaining', t('remaining'), (l) => l.budget_aed - committed(l)),
        ]}
      />
    </div>
  );
}

export const CostsPage = moneyPage(Costs);
