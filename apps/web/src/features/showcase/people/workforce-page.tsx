/** The page a developer or a consultant reads: who is on site, and whose papers need action. */
import { createChartFormatters } from '@pm/charts';
import type { ReactNode } from 'react';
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
import { Section } from './parts';
import { STATE_TONE, usePeople, worstState } from './use-people';
import { useWords } from './words';
import {
  categoryTotals,
  datedDays,
  flagsOf,
  standingOf,
  tradeTotals,
  type Standing,
} from './workforce';

const TONE = { act: 'danger', watch: 'warning', ok: 'success' } as const;
const ORDER: Record<Standing, number> = { act: 0, watch: 1, ok: 2 };

/** A cell of two lines or more: the figure, and under it what goes with it. */
function Stacked({
  first,
  children,
  isNarrow = false,
}: {
  readonly first: ReactNode;
  readonly children: ReactNode;
  /** Lets a long name wrap, so that the other columns keep their place. */
  readonly isNarrow?: boolean;
}) {
  return (
    <span className={`flex flex-col items-start gap-1 ${isNarrow ? 'max-w-48' : ''}`}>
      <span className="font-medium">{first}</span>
      <span className="flex flex-col items-start gap-0.5 text-sm text-text-muted">{children}</span>
    </span>
  );
}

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
      papers: datedDays(flags).length === 0 ? null : worstState(datedDays(flags)),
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
          // Four columns of two lines each, so that the table fits a tablet with the standing in view.
          columns={[
            {
              key: 'company',
              header: t('common.company'),
              cell: (row) => (
                <Stacked
                  isNarrow
                  first={
                    row.companyId ? (
                      <RecordLink to={`people/companies?q=${encodeURIComponent(row.name)}`}>
                        {row.name}
                      </RecordLink>
                    ) : (
                      row.name
                    )
                  }
                >
                  <StatusPill tone={TONE[row.standing]}>{t(`standing.${row.standing}`)}</StatusPill>
                </Stacked>
              ),
              sortBy: (row) => row.name,
            },
            {
              key: 'deployed',
              header: t('workforce.onProject'),
              cell: (row) => (
                <Stacked first={number(row.deployed)}>
                  {row.fourWeeksAgo !== null &&
                    t('workforce.wasBefore', { number: number(row.fourWeeksAgo) })}
                </Stacked>
              ),
              sortBy: (row) => row.deployed,
            },
            {
              key: 'present',
              header: t('workforce.presentToday'),
              cell: (row) => (
                <Stacked first={number(row.today.present)}>
                  <span>{t('workforce.absentCount', { number: number(row.today.absent) })}</span>
                  <span>{t('workforce.stoppedCount', { number: number(row.blockedAtGate) })}</span>
                </Stacked>
              ),
              sortBy: (row) => row.today.present,
            },
            {
              key: 'expired',
              header: t('workforce.papers'),
              cell: (row) => (
                <Stacked first={t('workforce.expiredCount', { number: number(row.expired) })}>
                  <span>{t('workforce.expiringCount', { number: number(row.expiring) })}</span>
                  {row.papers !== null && (
                    <span className="flex flex-col items-start gap-1">
                      {t('workforce.companyPapers')}
                      {/* Short words: the long ones push the column off a tablet. */}
                      <StatusPill tone={STATE_TONE[row.papers]}>
                        {t(`workforce.short.${row.papers}`)}
                      </StatusPill>
                    </span>
                  )}
                </Stacked>
              ),
              sortBy: (row) => row.expired,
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
