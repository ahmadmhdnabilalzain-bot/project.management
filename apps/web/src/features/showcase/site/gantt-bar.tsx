/** What one row draws: a milestone's two diamonds, a package's bracket or an activity's bars. */
import { cx } from '../../../components/ui/class-names';
import type { ProjectSeed } from './data';
import type { Row } from './gantt-rows';
import type { Site } from './page';

export interface Place {
  readonly at: (day: number) => number;
  readonly span: (start: number, finish: number) => { insetInlineStart: number; width: number };
}

export function Bar({
  row,
  site,
  place,
}: {
  readonly row: Row;
  readonly site: Site;
  readonly place: Place;
}) {
  const { t, planDate: date, percent, data } = site;
  const { at, span } = place;

  if (row.kind === 'milestones') {
    return (
      <>
        {data.project.milestones.map((milestone) => (
          <Diamonds key={milestone.id} milestone={milestone} site={site} at={at} />
        ))}
      </>
    );
  }
  if (row.kind === 'milestone') {
    const milestone = data.project.milestones.find((m) => m.id === row.id);
    return milestone ? <Diamonds milestone={milestone} site={site} at={at} /> : null;
  }
  if (row.kind === 'group') {
    const start = Math.min(...row.rows.map((a) => a.start));
    const finish = Math.max(...row.rows.map((a) => a.finish));
    return (
      <span
        aria-hidden="true"
        className="absolute top-3 h-1.5 rounded-full bg-grey-700"
        style={span(start, finish)}
      />
    );
  }
  const a = row.activity;
  const done = a.progress_pct >= 100;
  return (
    <>
      <span className="sr-only">
        {t('programme.rowSummary', {
          from: date(a.planned_start_day),
          to: date(a.planned_finish_day),
          finish: date(a.finish),
          progress: percent(a.progress_pct),
        })}
      </span>
      <span
        aria-hidden="true"
        className={cx(
          'absolute top-1.5 h-3.5 overflow-hidden rounded-sm',
          done
            ? 'bg-chart-1'
            : a.critical
              ? 'border border-critical bg-critical-tint'
              : 'border border-accent bg-accent-tint',
        )}
        style={span(a.start, a.finish)}
      >
        {!done && a.progress_pct > 0 && (
          <span
            className={cx('absolute inset-y-0 start-0', a.critical ? 'bg-critical' : 'bg-chart-1')}
            style={{ width: `${a.progress_pct}%` }}
          />
        )}
      </span>
      <span
        aria-hidden="true"
        className="absolute bottom-1 h-1 bg-grey-300"
        style={span(a.planned_start_day, a.planned_finish_day)}
      />
    </>
  );
}

function Diamonds({
  milestone,
  site,
  at,
}: {
  readonly milestone: ProjectSeed['milestones'][number];
  readonly site: Site;
  readonly at: Place['at'];
}) {
  const { t, planDate: date, percent } = site;
  const forecast = milestone.actual_day ?? milestone.forecast_day;
  const slipped = forecast > milestone.baseline_day && milestone.status === 'slipping';
  const diamond = (day: number, look: string) => (
    <span
      aria-hidden="true"
      title={t(`milestone.${milestone.id}` as never)}
      className={cx('absolute top-2.5 size-3 -translate-x-1/2 rotate-45 rtl:translate-x-1/2', look)}
      style={{ insetInlineStart: at(day) }}
    />
  );
  return (
    <>
      <span className="sr-only">
        {t(`milestone.${milestone.id}` as never)}.{' '}
        {t('programme.rowSummary', {
          from: date(milestone.baseline_day),
          to: date(milestone.baseline_day),
          finish: date(forecast),
          progress: percent(milestone.actual_day === null ? 0 : 100),
        })}
      </span>
      {diamond(milestone.baseline_day, 'border border-grey-700 bg-surface')}
      {diamond(forecast, slipped ? 'bg-critical' : 'bg-ink')}
    </>
  );
}
