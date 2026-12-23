/**
 * The programme as a Gantt chart. Positions are logical (`inset-inline-start`), so time runs in
 * the reading direction. Each row says in words what its bar draws; the table view holds the same.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '../../../components/ui/class-names';
import { ChevronDownIcon, ChevronIcon } from '../../../components/ui/icons';
import { RecordLink } from '../ui';
import { Bar } from './gantt-bar';
import { rowKey, ticks, type Row, type Zoom } from './gantt-rows';
import type { Activity } from './model/programme';
import type { Site } from './page';

const PX_PER_DAY: Record<Zoom, number> = { month: 3, week: 14 };
const ROW = 32;

export function Gantt({
  site,
  activities,
  zoom,
  showMilestones,
}: {
  readonly site: Site;
  readonly activities: readonly Activity[];
  readonly zoom: Zoom;
  readonly showMilestones: boolean;
}) {
  const { t, nameIn, format, data, language } = site;
  // Finished work packages start closed, so that the chart opens on the work of today.
  const [closed, setClosed] = useState<ReadonlySet<string>>(
    () => new Set(data.project.work_packages.filter((p) => p.actual_pct >= 100).map((p) => p.id)),
  );
  const [current, setCurrent] = useState<string>('milestones');
  const scroller = useRef<HTMLDivElement>(null);
  const px = PX_PER_DAY[zoom];
  const from = data.project.project.start_day - 7;
  const to = data.project.project.handover_day + 21;
  const width = (to - from) * px;
  const at = (day: number) => (day - from) * px;
  const span = (start: number, finish: number) => ({
    insetInlineStart: (start - from) * px,
    width: Math.max(px * (finish - start + 1), 3),
  });
  const { months, weeks } = useMemo(() => ticks(site, from, to, zoom), [site, from, to, zoom]);

  const rows = useMemo(() => {
    const list: Row[] = [];
    if (showMilestones) {
      list.push({ kind: 'milestones' });
      if (!closed.has('milestones')) {
        list.push(
          ...data.project.milestones.map((m) => ({ kind: 'milestone' as const, id: m.id })),
        );
      }
    }
    for (const pkg of data.project.work_packages) {
      const own = activities.filter((a) => a.work_package === pkg.id);
      if (own.length === 0) continue;
      list.push({ kind: 'group', pkg: pkg.id, rows: own });
      if (!closed.has(pkg.id)) {
        list.push(...own.map((activity) => ({ kind: 'activity' as const, activity })));
      }
    }
    return list;
  }, [activities, closed, data.project, showMilestones]);

  const keys = rows.map(rowKey);
  const active = keys.includes(current) ? current : (keys[0] ?? '');

  // Open with today a third of the way in, whichever way the page reads.
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const offset = Math.max(0, (0 - from) * px - element.clientWidth / 4);
    element.scrollLeft = language === 'ar' ? -offset : offset;
  }, [from, px, language]);

  const toggle = (id: string) => {
    setClosed((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = keys.indexOf(active);
    const next =
      event.key === 'ArrowDown'
        ? index + 1
        : event.key === 'ArrowUp'
          ? index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? keys.length - 1
              : undefined;
    if (next === undefined) return;
    const key = keys[Math.min(Math.max(next, 0), keys.length - 1)];
    if (key === undefined) return;
    event.preventDefault();
    setCurrent(key);
    const row = event.currentTarget.querySelector<HTMLElement>(`[data-row="${key}"]`);
    row?.querySelector<HTMLElement>('a, button')?.focus();
  };

  if (activities.length === 0) return <p className="text-text-muted">{t('programme.none')}</p>;

  const nameCell =
    'sticky start-0 z-10 flex w-60 shrink-0 items-center border-e border-divider bg-surface px-2 lg:w-96';
  const floatCell = 'ms-auto w-12 shrink-0 text-end text-xs tabular-nums';
  const tab = (key: string) => (key === active ? 0 : -1);

  // The links between activities, drawn from a finish or a start to the start or finish.
  const rowOf = new Map(rows.map((row, index) => [rowKey(row), index]));
  const byId = new Map(activities.map((a) => [a.id, a]));
  const links = activities.flatMap((a) =>
    a.predecessors.flatMap((link) => {
      const before = byId.get(link.activity);
      const y1 = rowOf.get(link.activity);
      const y2 = rowOf.get(a.id);
      if (!before || y1 === undefined || y2 === undefined) return [];
      const x1 = link.type === 'SS' ? at(before.start) : at(before.finish + 1);
      const x2 = link.type === 'FF' ? at(a.finish + 1) : at(a.start);
      const mid = link.type === 'FF' ? Math.max(x1, x2) + 6 : Math.min(x1, x2) - 6;
      const path = `M${x1} ${y1 * ROW + 14}H${mid}V${y2 * ROW + 14}H${x2}`;
      const isShown = active === a.id || active === before.id;
      const isCritical = a.critical && before.critical;
      return [{ id: `${before.id}-${a.id}-${link.type}`, path, isShown, isCritical }];
    }),
  );

  return (
    <div className="flex flex-col gap-2">
      <ul
        aria-label={t('programme.legend')}
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted"
      >
        {(
          [
            ['legendBaseline', 'h-1 bg-grey-300'],
            ['legendDone', 'h-2.5 bg-chart-1'],
            ['legendForecast', 'h-2.5 border border-accent bg-accent-tint'],
            ['legendCritical', 'h-2.5 border border-critical bg-critical-tint'],
            ['legendMilestone', 'size-2.5 rotate-45 bg-ink'],
          ] as const
        ).map(([key, mark]) => (
          <li key={key} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cx('inline-block', key !== 'legendMilestone' && 'w-5', mark)}
            />
            {t(`programme.${key}`)}
          </li>
        ))}
        <li className="ms-auto">{t('programme.keys')}</li>
      </ul>
      <div
        ref={scroller}
        className="relative max-h-[calc(100dvh-12rem)] min-h-80 overflow-auto rounded-card border border-card-line bg-surface shadow-elev-1"
      >
        <div
          role="treegrid"
          aria-label={t('programme.title')}
          aria-rowcount={rows.length + 1}
          onKeyDown={onKeyDown}
          className="relative w-max"
        >
          <div
            role="row"
            className="sticky top-0 z-20 flex h-11 border-b border-divider-strong bg-surface text-xs text-text-muted"
          >
            <div role="columnheader" className={cx(nameCell, 'z-30 gap-2 font-medium')}>
              <span>{t('programme.activity')}</span>
              <span className={floatCell}>{t('programme.float')}</span>
            </div>
            <div role="columnheader" className="relative" style={{ width }}>
              <span className="sr-only">{t('programme.zoom')}</span>
              <div aria-hidden="true">
                {months.map((tick, index) => (
                  <span
                    key={tick.day}
                    className="absolute top-1 overflow-hidden whitespace-nowrap border-s border-divider ps-1 font-medium text-text"
                    style={{
                      insetInlineStart: at(tick.day),
                      width: at(months[index + 1]?.day ?? to) - at(tick.day),
                    }}
                  >
                    {tick.label}
                  </span>
                ))}
                {weeks.map((tick) => (
                  <span
                    key={tick.day}
                    className="absolute bottom-1 border-s border-divider ps-1"
                    style={{ insetInlineStart: at(tick.day) }}
                  >
                    {tick.label}
                  </span>
                ))}
                <span
                  className="absolute bottom-0 z-10 -translate-x-1/2 rounded-t-control bg-accent px-1.5 font-medium text-on-accent rtl:translate-x-1/2"
                  style={{ insetInlineStart: at(0) }}
                >
                  {t('programme.today')}
                </span>
              </div>
            </div>
          </div>

          <div className="relative">
            {/* Month lines and today, behind the bars and in step with the header. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 start-60 lg:start-96"
              style={{ width }}
            >
              {months.slice(1).map((tick) => (
                <span
                  key={tick.day}
                  className="absolute inset-y-0 border-s border-divider"
                  style={{ insetInlineStart: at(tick.day) }}
                />
              ))}
              <svg
                width={width}
                height={rows.length * ROW}
                className="absolute top-0 start-0 rtl:-scale-x-100"
                fill="none"
              >
                {links.map((link) => (
                  <path
                    key={link.id}
                    d={link.path}
                    strokeWidth={link.isShown ? 1.75 : 1}
                    className={
                      link.isShown
                        ? 'stroke-ink'
                        : link.isCritical
                          ? 'stroke-critical opacity-60'
                          : 'stroke-grey-500 opacity-40'
                    }
                  />
                ))}
              </svg>
              <span
                className="absolute inset-y-0 border-s-2 border-accent"
                style={{ insetInlineStart: at(0) }}
              />
            </div>

            {rows.map((row, index) => {
              const key = rowKey(row);
              const isGroup = row.kind === 'group' || row.kind === 'milestones';
              return (
                <div
                  key={key}
                  data-row={key}
                  role="row"
                  aria-rowindex={index + 2}
                  aria-level={isGroup ? 1 : 2}
                  {...(isGroup ? { 'aria-expanded': !closed.has(key) } : {})}
                  onFocus={() => {
                    setCurrent(key);
                  }}
                  onMouseEnter={() => {
                    setCurrent(key);
                  }}
                  className={cx(
                    'group flex border-b border-divider text-sm',
                    isGroup && 'font-medium',
                  )}
                  style={{ height: ROW }}
                >
                  <div
                    role="gridcell"
                    className={cx(
                      nameCell,
                      'gap-1 group-hover:bg-surface-2',
                      isGroup && 'bg-surface-2',
                    )}
                  >
                    {isGroup ? (
                      <button
                        type="button"
                        tabIndex={tab(key)}
                        className="flex min-h-6 min-w-0 items-center gap-1 text-start"
                        aria-label={t('programme.collapse', {
                          name:
                            row.kind === 'group'
                              ? t(`package.${row.pkg}` as never)
                              : t('programme.milestones'),
                        })}
                        onClick={() => {
                          toggle(key);
                        }}
                      >
                        {closed.has(key) ? (
                          <ChevronIcon className="size-4 shrink-0 rtl:-scale-x-100" />
                        ) : (
                          <ChevronDownIcon className="size-4 shrink-0" />
                        )}
                        <span className="truncate">
                          {row.kind === 'group'
                            ? t(`package.${row.pkg}` as never)
                            : t('programme.milestones')}
                        </span>
                      </button>
                    ) : row.kind === 'milestone' ? (
                      <span tabIndex={tab(key)} className="truncate ps-5">
                        {t(`milestone.${row.id}` as never)}
                      </span>
                    ) : (
                      <>
                        <bdi className="hidden w-14 shrink-0 ps-1 text-xs text-text-muted lg:inline">
                          {row.activity.wbs_code}
                        </bdi>
                        <span
                          className="min-w-0 truncate [&_a]:text-text [&_a]:no-underline [&_a:hover]:underline"
                          title={nameIn(row.activity)}
                        >
                          <RecordLink to={`site/programme/${row.activity.id}`}>
                            {nameIn(row.activity)}
                          </RecordLink>
                        </span>
                        <span
                          className={cx(
                            floatCell,
                            row.activity.critical && 'font-medium text-critical',
                          )}
                        >
                          {row.activity.float === null
                            ? ''
                            : t('programme.floatDays', { days: format.number(row.activity.float) })}
                        </span>
                      </>
                    )}
                  </div>
                  <div role="gridcell" className="relative" style={{ width }}>
                    <Bar row={row} site={site} place={{ at, span }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
