import { useMemo } from 'react';
import { Card } from '../../../components/ui/card';
import { cx } from '../../../components/ui/class-names';
import { DataTable } from '../../../components/ui/data-table';
import { ChartSuspense, LazySCurveChart } from '../../../components/widgets/lazy-charts';
import { useChartSetup } from './chart-setup';
import { RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { curve, lookAhead, pointsBetween, progressOf } from './model/programme';
import { Building } from './building';
import { Enclosure } from './enclosure';
import { Matrix } from './matrix';
import { sitePage, useSite, type Site } from './page';

function Curve({ site }: { readonly site: Site }) {
  const { t, activities, data, percent, planDate } = site;
  const chart = useChartSetup(site);
  // The programme's figures are those of the day they were taken, not of the day they are read.
  const asOf = planDate(0);
  const labels = { ...chart.labels, today: t('programme.today', { date: asOf }) };
  const points = useMemo(() => curve(activities, data.project), [activities, data.project]);
  const finish = points.at(-1)?.day ?? 0;
  const now = progressOf(activities);
  const caption = t('progress.caption', {
    actual: percent(now?.actual ?? 0),
    planned: percent(now?.planned ?? 0),
    date: planDate(finish),
    asOf,
  });
  return (
    <Card title={t('progress.curve')}>
      <ChartSuspense loadingLabel={t('progress.loading')} aspectRatio={2.6}>
        <LazySCurveChart
          {...chart}
          labels={labels}
          caption={caption}
          aspectRatio={2.6}
          today={site.isoPlanDay(0)}
          forecast={{ date: site.isoPlanDay(finish), value: 100 }}
          points={points.map((p) => ({
            date: site.isoPlanDay(p.day),
            planned: p.planned,
            actual: p.actual,
          }))}
        />
      </ChartSuspense>
    </Card>
  );
}

function Packages({ site }: { readonly site: Site }) {
  const { t, activities, data, percent, format } = site;
  const rows = data.project.work_packages.map((pkg) => {
    const figures = progressOf(activities.filter((a) => a.work_package === pkg.id));
    return {
      id: pkg.id,
      weight: pkg.weight,
      planned: figures?.planned ?? 0,
      actual: figures?.actual ?? 0,
    };
  });
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t('progress.packages')}</h2>
      <DataTable
        caption={t('progress.packages')}
        isCaptionHidden
        rows={rows}
        getRowId={(r) => r.id}
        columns={[
          {
            key: 'name',
            header: t('progress.package'),
            cell: (r) => t(`package.${r.id}` as never),
          },
          {
            key: 'weight',
            header: t('progress.weight'),
            align: 'end',
            cell: (r) => percent(r.weight),
          },
          {
            key: 'planned',
            header: t('progress.planned'),
            align: 'end',
            cell: (r) => percent(r.planned),
          },
          {
            key: 'actual',
            header: t('progress.actual'),
            align: 'end',
            cell: (r) => percent(r.actual),
          },
          {
            key: 'gap',
            header: t('progress.gap'),
            align: 'end',
            cell: (r) => (
              <bdi className={cx(r.actual < r.planned - 0.05 && 'font-medium text-critical')}>
                {format.number(pointsBetween(r.planned, r.actual), {
                  maximumFractionDigits: 1,
                  signDisplay: 'exceptZero',
                })}
              </bdi>
            ),
          },
        ]}
      />
    </section>
  );
}

function LookAhead({ site }: { readonly site: Site }) {
  const { t, activities, nameIn, nameOf, planDate, percent } = site;
  const next = lookAhead(activities);
  const weeks = [
    { key: 'thisWeek', from: -Infinity, to: 7 },
    { key: 'nextWeek', from: 8, to: 14 },
    { key: 'thirdWeek', from: 15, to: 21 },
  ] as const;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{t('progress.lookAhead')}</h2>
      {weeks.map((week) => {
        // Work under way shows in the first week; later weeks list what starts in them.
        const rows = next.filter((a) => a.start >= week.from && a.start <= week.to);
        if (rows.length === 0) return null;
        return (
          <div key={week.key} className="flex flex-col gap-1">
            <h3 className="font-medium">{t(`progress.${week.key}`)}</h3>
            <DataTable
              caption={t(`progress.${week.key}`)}
              isCaptionHidden
              rows={rows}
              getRowId={(a) => a.id}
              columns={[
                {
                  key: 'name',
                  header: t('programme.activity'),
                  cell: (a) => (
                    <span className="flex min-w-40 flex-col">
                      <RecordLink to={`site/programme/${a.id}`}>{nameIn(a)}</RecordLink>
                      <bdi className="text-xs text-text-muted">{nameOf(a.responsible_company)}</bdi>
                    </span>
                  ),
                },
                { key: 'start', header: t('progress.start'), cell: (a) => planDate(a.start) },
                { key: 'finish', header: t('progress.finish'), cell: (a) => planDate(a.finish) },
                {
                  key: 'progress',
                  header: t('activity.progress'),
                  align: 'end',
                  cell: (a) => percent(a.progress_pct),
                },
              ]}
            />
          </div>
        );
      })}
    </section>
  );
}

function Delays({ site }: { readonly site: Site }) {
  const { t, data, nameOf, date, planDate, format, activities, nameIn } = site;
  const open = data.blockers.filter((b) => b.status === 'open');
  const late = activities.filter((a) => (a.float ?? 0) < 0);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{t('progress.delays')}</h2>
      <DataTable
        caption={t('progress.delays')}
        isCaptionHidden
        rows={open}
        getRowId={(b) => b.id}
        columns={[
          { key: 'cause', header: t('progress.cause'), cell: (b) => t(`blocker.${b.id}` as never) },
          {
            key: 'blocked',
            header: t('progress.waiting'),
            cell: (b) => <bdi>{nameOf(b.blocked_company)}</bdi>,
          },
          {
            key: 'holder',
            header: t('progress.holder'),
            cell: (b) => <bdi className="font-medium">{nameOf(b.blocking_company)}</bdi>,
          },
          { key: 'raised', header: t('progress.since'), cell: (b) => date(b.raised_day) },
          {
            key: 'needed',
            header: t('progress.neededBy'),
            cell: (b) => (
              <span className="flex flex-wrap items-center gap-2">
                {date(b.needed_by_day)}
                {b.needed_by_day < 0 && (
                  <StatusPill tone="danger">{t('progress.overdue')}</StatusPill>
                )}
              </span>
            ),
          },
        ]}
      />
      <h3 className="font-medium">{t('progress.lateActivities')}</h3>
      <DataTable
        caption={t('progress.lateActivities')}
        isCaptionHidden
        rows={late}
        getRowId={(a) => a.id}
        columns={[
          {
            key: 'name',
            header: t('programme.activity'),
            cell: (a) => <RecordLink to={`site/programme/${a.id}`}>{nameIn(a)}</RecordLink>,
          },
          {
            key: 'who',
            header: t('progress.holder'),
            cell: (a) => <bdi className="font-medium">{nameOf(a.responsible_company)}</bdi>,
          },
          {
            key: 'baseline',
            header: t('activity.plannedFinish'),
            cell: (a) => planDate(a.planned_finish_day),
          },
          {
            key: 'forecast',
            header: t('activity.forecastFinish'),
            cell: (a) => planDate(a.finish),
          },
          {
            key: 'float',
            header: t('programme.float'),
            align: 'end',
            cell: (a) => t('programme.floatDays', { days: format.number(a.float ?? 0) }),
          },
        ]}
      />
    </section>
  );
}

export const ProgressPage = sitePage(() => {
  const site = useSite();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <ShowcaseHeader
        title={site.t('progress.title')}
        description={site.t('progress.description')}
      />
      <Building site={site} />
      <Curve site={site} />
      <Enclosure site={site} />
      <Packages site={site} />
      <Matrix site={site} />
      <Delays site={site} />
      <LookAhead site={site} />
    </div>
  );
});
