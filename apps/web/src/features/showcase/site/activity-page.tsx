import { Facts, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import type { Activity } from './model/programme';
import type { Site } from './page';
import { stateOf, STATE_TONE } from './state';

export function ActivityPage({
  site,
  activity,
}: {
  readonly site: Site;
  readonly activity: Activity;
}) {
  const { t, nameIn, nameOf, date, percent, format, activities, data } = site;
  const byId = new Map(activities.map((a) => [a.id, a]));
  const before = activity.predecessors.flatMap((link) => {
    const other = byId.get(link.activity);
    return other ? [{ link, other }] : [];
  });
  const after = activities.flatMap((other) =>
    other.predecessors
      .filter((link) => link.activity === activity.id)
      .map((link) => ({ link, other })),
  );
  const reports = data.daily.reports
    .filter((r) => r.status !== 'drafting' && r.work.some((w) => w.activity === activity.id))
    .reverse();
  const actual = (day: number | null) => (day === null ? '—' : date(day));
  const linkList = (title: string, links: typeof before) => (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {links.length === 0 ? (
        <p className="text-text-muted">{t('activity.nothing')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {links.map(({ link, other }) => (
            <li key={other.id} className="flex flex-wrap items-baseline gap-x-2">
              <RecordLink to={`site/programme/${other.id}`}>{nameIn(other)}</RecordLink>
              <span className="text-sm text-text-muted">
                {t(`link.${link.type}`)}
                {link.lag_days > 0 && ` ${t('link.lag', { days: format.number(link.lag_days) })}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={nameIn(activity)}
        subtitle={
          <StatusPill tone={STATE_TONE[stateOf(activity)]} className="self-start">
            {t(`state.${stateOf(activity)}`)}
          </StatusPill>
        }
        breadcrumbs={[{ label: t('activity.breadcrumb') }, { label: activity.wbs_code }]}
      />
      <Facts
        facts={[
          { label: t('activity.package'), value: t(`package.${activity.work_package}` as never) },
          {
            label: t('activity.responsible'),
            value: <bdi>{nameOf(activity.responsible_company)}</bdi>,
          },
          { label: t('activity.floor'), value: t(`floor.${activity.floor}` as never) },
          { label: t('activity.progress'), value: percent(activity.progress_pct) },
          { label: t('activity.plannedStart'), value: date(activity.planned_start_day) },
          { label: t('activity.plannedFinish'), value: date(activity.planned_finish_day) },
          activity.actual_start_day === null
            ? { label: t('activity.forecastStart'), value: date(activity.start) }
            : { label: t('activity.actualStart'), value: actual(activity.actual_start_day) },
          activity.actual_finish_day === null
            ? { label: t('activity.forecastFinish'), value: date(activity.finish) }
            : { label: t('activity.actualFinish'), value: actual(activity.actual_finish_day) },
          {
            label: t('activity.float'),
            value:
              activity.float === null
                ? '—'
                : t('programme.floatDays', { days: format.number(activity.float) }),
          },
          ...(activity.milestone
            ? [
                {
                  label: t('activity.milestone'),
                  value: t(`milestone.${activity.milestone}` as never),
                },
              ]
            : []),
        ]}
      />
      <div className="grid gap-5 lg:grid-cols-2">
        {linkList(t('activity.before'), before)}
        {linkList(t('activity.after'), after)}
      </div>
      {reports.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">{t('activity.reports')}</h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {reports.map((report) => (
              <li key={report.id}>
                <RecordLink to={`site/reports/${report.id}`}>
                  <bdi>{report.number}</bdi> · {date(report.day)}
                </RecordLink>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
