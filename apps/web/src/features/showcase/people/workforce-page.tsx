/** The page a developer or a consultant reads: who is on site, and whose papers need action. */
import { createChartFormatters } from '@pm/charts';
import { Skeleton } from '../../../components/ui/skeleton';
import {
  ChartSuspense,
  LazyBarChart,
  LazyLineChart,
} from '../../../components/widgets/lazy-charts';
import { DataTable } from '../../../components/ui/data-table';
import { dayFrom, uaeToday, asDate } from '../seed';
import { Figures, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { isWorkingDay, siteDaysUpTo } from './calendar';
import { Section, StatePill } from './parts';
import { usePeople, worstState } from './use-people';
import { useWords } from './words';
import { categoryTotals, flagsOf, standingOf, tradeTotals, type Standing } from './workforce';

const TONE = { act: 'danger', watch: 'warning', ok: 'success' } as const;
const ORDER: Record<Standing, number> = { act: 0, watch: 1, ok: 2 };

export function WorkforcePage() {
  const { t, number, format, companyName, trade, dir } = useWords();
  const people = usePeople();
  if (!people) return <Skeleton />;
  const { summary, facts, companyFlags } = people;
  const today = uaeToday();
  const now = summary.days.at(-1) ?? { present: 0, late: 0, absent: 0, blocked: 0 };
  const planned = facts.plannedByWeek.at(-1) ?? 0;
  const behind = planned - summary.deployed;
  const categories = categoryTotals(summary);
  const expired = categories.reduce((sum, row) => sum + row.expired, 0);
  const expiring = categories.reduce((sum, row) => sum + row.expiring, 0);

  const rows = summary.groups.map((group) => {
    const flags = flagsOf(companyFlags, group.companyId);
    const total = (state: 'expiring' | 'expired') =>
      Object.values(group.categories).reduce((sum, counts) => sum + counts[state], 0);
    return {
      ...group,
      id: group.companyId ?? 'others',
      name: companyName(facts, group.companyId),
      expired: total('expired'),
      expiring: total('expiring'),
      standing: standingOf(group, flags),
      papers: flags.length === 0 ? null : worstState(flags.map((flag) => flag.day)),
    };
  });
  const toAct = rows.filter((row) => row.standing === 'act').length;

  const chartLabels = (xAxis: string) => ({
    showTable: t('chart.showTable'),
    hideTable: t('chart.hideTable'),
    legend: t('chart.legend'),
    noValue: t('chart.noValue'),
    xAxis,
  });
  const formatters = createChartFormatters({ locale: format.locale });
  const weeks = summary.deployedByWeek.map((_, index) =>
    dayFrom(today, (index - (summary.deployedByWeek.length - 1)) * 7),
  );
  const siteDays = siteDaysUpTo(today, summary.days.length);
  const line = (key: 'present' | 'absent' | 'late') => ({
    id: key,
    label: t(`attendance.${key}`),
    points: summary.days.map((day, index) => ({
      x: siteDays[index] ?? today,
      y: day[key],
    })),
  });

  return (
    <div className="flex flex-col gap-6">
      <ShowcaseHeader title={t('workforce.title')} description={t('workforce.about')} />
      <Figures
        tiles={[
          {
            label: t('workforce.onProject'),
            value: number(summary.deployed),
            status:
              behind > 0
                ? { tone: 'warning', label: t('workforce.belowPlan', { number: number(behind) }) }
                : { tone: 'success', label: t('workforce.onPlan') },
          },
          {
            label: t(
              isWorkingDay(today, 'site') ? 'workforce.presentToday' : 'workforce.presentLastDay',
            ),
            value: number(now.present),
            status: {
              tone: now.absent > 0 ? 'warning' : 'success',
              label: t('workforce.lateAbsent', {
                late: number(now.late),
                absent: number(now.absent),
              }),
            },
          },
          {
            label: t('workforce.expiredDocuments'),
            value: number(expired),
            status: {
              tone: expired > 0 ? 'danger' : 'success',
              label: t('workforce.expiringSoon', { number: number(expiring) }),
            },
          },
          {
            label: t('workforce.companiesToAct'),
            value: number(toAct),
            status: {
              tone: toAct > 0 ? 'danger' : 'success',
              label: t('workforce.ofCompanies', { number: number(rows.length) }),
            },
          },
        ]}
      />
      {summary.incomplete && <p className="text-sm text-text-muted">{t('common.incomplete')}</p>}

      <Section title={t('workforce.byCompany')}>
        <Register
          caption={t('workforce.byCompany')}
          rows={[...rows].sort((a, b) => ORDER[a.standing] - ORDER[b.standing])}
          getRowId={(row) => row.id}
          searchText={(row) => row.name}
          filters={[
            {
              key: 'standing',
              label: t('standing.label'),
              options: (['act', 'watch', 'ok'] as const).map((value) => ({
                value,
                label: t(`standing.${value}`),
              })),
              valueOf: (row) => row.standing,
            },
          ]}
          columns={[
            {
              key: 'company',
              header: t('common.company'),
              cell: (row) =>
                row.companyId ? (
                  <RecordLink to={`people/companies?q=${encodeURIComponent(row.name)}`}>
                    {row.name}
                  </RecordLink>
                ) : (
                  row.name
                ),
              sortBy: (row) => row.name,
            },
            {
              key: 'deployed',
              header: t('workforce.onProject'),
              align: 'end',
              cell: (row) => number(row.deployed),
              sortBy: (row) => row.deployed,
            },
            {
              key: 'change',
              header: t('workforce.fourWeeksAgo'),
              align: 'end',
              cell: (row) => (row.fourWeeksAgo === null ? '—' : number(row.fourWeeksAgo)),
            },
            {
              key: 'present',
              header: t('attendance.present'),
              align: 'end',
              cell: (row) => number(row.today.present),
              sortBy: (row) => row.today.present,
            },
            {
              key: 'absent',
              header: t('attendance.absent'),
              align: 'end',
              cell: (row) => number(row.today.absent),
              sortBy: (row) => row.today.absent,
            },
            {
              key: 'blocked',
              header: t('workforce.stoppedAtGate'),
              align: 'end',
              cell: (row) => number(row.blockedAtGate),
              sortBy: (row) => row.blockedAtGate,
            },
            {
              key: 'expired',
              header: t('state.expired'),
              align: 'end',
              cell: (row) => number(row.expired),
              sortBy: (row) => row.expired,
            },
            {
              key: 'expiring',
              header: t('state.expiring'),
              align: 'end',
              cell: (row) => number(row.expiring),
              sortBy: (row) => row.expiring,
            },
            {
              key: 'papers',
              header: t('workforce.companyPapers'),
              cell: (row) => (row.papers === null ? '—' : <StatePill state={row.papers} />),
            },
            {
              key: 'standing',
              header: t('standing.label'),
              cell: (row) => (
                <StatusPill tone={TONE[row.standing]}>{t(`standing.${row.standing}`)}</StatusPill>
              ),
            },
          ]}
        />
      </Section>

      <Section title={t('workforce.documentsByKind')}>
        <DataTable
          caption={t('workforce.documentsByKind')}
          isCaptionHidden
          rows={categories}
          getRowId={(row) => row.category}
          columns={[
            { key: 'kind', header: t('common.kind'), cell: (row) => t(`category.${row.category}`) },
            ...(['valid', 'expiring', 'expired'] as const).map((state) => ({
              key: state,
              header: t(`state.${state}`),
              align: 'end' as const,
              cell: (row: (typeof categories)[number]) => number(row[state]),
            })),
          ]}
        />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title={t('workforce.againstPlan')}>
          <ChartSuspense loadingLabel={t('chart.loading')}>
            <LazyBarChart
              caption={t('workforce.againstPlanAbout')}
              labels={chartLabels(t('workforce.weekTo'))}
              formatters={formatters}
              dir={dir}
              categories={weeks.map((day) => ({ id: day, label: format.date(asDate(day)) }))}
              series={[
                { id: 'planned', label: t('workforce.planned'), values: facts.plannedByWeek },
                { id: 'actual', label: t('workforce.onProject'), values: summary.deployedByWeek },
              ]}
            />
          </ChartSuspense>
        </Section>
        <Section title={t('workforce.attendanceTrend')}>
          <ChartSuspense loadingLabel={t('chart.loading')}>
            <LazyLineChart
              caption={t('workforce.attendanceTrendAbout')}
              labels={chartLabels(t('common.date'))}
              formatters={formatters}
              dir={dir}
              series={[line('present'), line('late'), line('absent')]}
            />
          </ChartSuspense>
        </Section>
      </div>

      <Section title={t('workforce.byTrade')}>
        <DataTable
          caption={t('workforce.byTrade')}
          isCaptionHidden
          rows={tradeTotals(summary)}
          getRowId={(row) => row.trade ?? 'others'}
          columns={[
            { key: 'trade', header: t('common.trade'), cell: (row) => trade(facts, row.trade) },
            {
              key: 'people',
              header: t('workforce.people'),
              align: 'end',
              cell: (row) => number(row.total),
            },
            {
              key: 'companies',
              header: t('workforce.companiesWithTrade'),
              align: 'end',
              cell: (row) => number(row.companies),
            },
          ]}
        />
      </Section>
    </div>
  );
}
