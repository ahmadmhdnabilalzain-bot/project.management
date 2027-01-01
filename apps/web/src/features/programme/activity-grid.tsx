/**
 * The activities as a table, and beside it their bars on one time axis. Rows of both have one
 * fixed height, so that they line up. The bars are pictures of what the table says in words.
 * Positions are logical, so time runs from right to left in Arabic.
 */
import type { Programme, ProgrammeActivity } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useName } from './names';
import { barOf, linkLines, monthTicks, spanOf, type Span } from './timeline';

const ROW = 44;
const LINE_UNITS = 1000;

const HEAD = 'h-11 border-b border-divider-strong px-2 text-start font-medium whitespace-nowrap';
const CELL = 'h-11 border-b border-divider px-2 whitespace-nowrap';

export function ActivityGrid({
  programme,
  rows,
  onOpen,
}: {
  readonly programme: Programme;
  /** The activities shown, in the order shown. */
  readonly rows: readonly ProgrammeActivity[];
  /** Absent for a reader: codes are then plain text. */
  readonly onOpen?: ((activity: ProgrammeActivity) => void) | undefined;
}) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const name = useName();
  const day = (date: string) => format.date(new Date(date));
  const codes = new Map(programme.activities.map((a) => [a.id, a.code]));
  const predecessors = (id: string) =>
    programme.links
      .filter((link) => link.successorId === id)
      .map((link) => {
        const lag = link.lagDays === 0 ? '' : link.lagDays > 0 ? `+${link.lagDays}` : link.lagDays;
        return `${codes.get(link.predecessorId) ?? ''} ${link.type}${lag}`;
      })
      .join(', ');

  return (
    <div
      role="region"
      aria-label={t('grid.caption')}
      tabIndex={0}
      className="overflow-x-auto rounded-card border border-divider bg-surface"
    >
      <div className="flex min-w-max">
        <table className="border-separate border-spacing-0 text-sm">
          <caption className="sr-only">{t('grid.caption')}</caption>
          <thead>
            <tr>
              <th scope="col" className={HEAD}>
                {t('field.code')}
              </th>
              <th scope="col" className={HEAD}>
                {t('field.name')}
              </th>
              <th scope="col" className={HEAD}>
                {t('grid.days')}
              </th>
              <th scope="col" className={HEAD}>
                {t('grid.start')}
              </th>
              <th scope="col" className={HEAD}>
                {t('grid.finish')}
              </th>
              <th scope="col" className={HEAD}>
                {t('grid.float')}
              </th>
              <th scope="col" className={HEAD}>
                {t('grid.predecessors')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((activity) => (
              <tr key={activity.id}>
                <th scope="row" className={`${CELL} text-start font-medium`}>
                  {onOpen === undefined ? (
                    <bdi>{activity.code}</bdi>
                  ) : (
                    <button
                      type="button"
                      className="min-h-11 min-w-11 text-start text-accent-text underline-offset-4 hover:underline"
                      onClick={() => {
                        onOpen(activity);
                      }}
                    >
                      <bdi>{activity.code}</bdi>
                    </button>
                  )}
                </th>
                <td className={`${CELL} max-w-64 truncate`} title={name(activity)}>
                  <bdi>{name(activity)}</bdi>
                </td>
                <td className={`${CELL} text-end tabular-nums`}>
                  {format.number(activity.durationDays)}
                </td>
                <td className={CELL}>{day(activity.earlyStart)}</td>
                <td className={CELL}>{day(activity.earlyFinish)}</td>
                <td className={CELL}>
                  {activity.critical ? (
                    <Badge tone="danger">{t('grid.critical')}</Badge>
                  ) : activity.totalFloatDays === null ? (
                    '–'
                  ) : (
                    <span className="tabular-nums">{format.number(activity.totalFloatDays)}</span>
                  )}
                </td>
                <td className={CELL}>
                  <bdi dir="ltr">{predecessors(activity.id)}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Bars programme={programme} rows={rows} />
      </div>
    </div>
  );
}

function Bars({
  programme,
  rows,
}: {
  readonly programme: Programme;
  readonly rows: readonly ProgrammeActivity[];
}) {
  const format = useFormatters();
  const span = spanOf(programme);
  return (
    <div aria-hidden="true" className="min-w-[32rem] flex-1 border-s border-divider-strong">
      <div className="relative h-11 border-b border-divider-strong text-xs text-text-muted">
        {monthTicks(span).map((tick) => (
          <span
            key={tick.date}
            className="absolute top-3 border-s border-divider-strong ps-1 whitespace-nowrap"
            style={{ insetInlineStart: `${tick.at}%` }}
          >
            {format.dateParts(new Date(tick.date), { month: 'short', year: '2-digit' })}
          </span>
        ))}
      </div>
      <div className="relative">
        <LinkLayer programme={programme} rows={rows} span={span} />
        {rows.map((activity) => (
          <BarRow key={activity.id} activity={activity} span={span} />
        ))}
      </div>
    </div>
  );
}

function BarRow({ activity, span }: { readonly activity: ProgrammeActivity; readonly span: Span }) {
  const bar = barOf(activity, span);
  const tone = activity.critical ? 'bg-critical' : 'bg-accent';
  return (
    <div className="relative h-11 border-b border-divider" data-critical={activity.critical}>
      {activity.kind === 'task' ? (
        <span
          className={`absolute top-3.5 h-4 rounded-sm ${tone}`}
          style={{ insetInlineStart: `${bar.start}%`, width: `${bar.end - bar.start}%` }}
        />
      ) : (
        <span
          className={`absolute top-3.5 -ms-2 size-4 rotate-45 ${tone}`}
          style={{ insetInlineStart: `${bar.start}%` }}
        />
      )}
    </div>
  );
}

/** One path per link: out of the predecessor, down to the successor's row, and into it. */
function LinkLayer({
  programme,
  rows,
  span,
}: {
  readonly programme: Programme;
  readonly rows: readonly ProgrammeActivity[];
  readonly span: Span;
}) {
  const height = rows.length * ROW;
  const x = (percent: number) => (percent / 100) * LINE_UNITS;
  const y = (row: number) => row * ROW + ROW / 2;
  return (
    <svg
      viewBox={`0 0 ${LINE_UNITS} ${height}`}
      preserveAspectRatio="none"
      height={height}
      className="pointer-events-none absolute inset-x-0 top-0 z-10 w-full rtl:-scale-x-100"
    >
      {linkLines(rows, programme.links, span).map((line) => (
        <path
          key={line.key}
          d={`M ${x(line.from.at)} ${y(line.from.row)} H ${x(line.to.at)} V ${y(line.to.row)}`}
          fill="none"
          vectorEffect="non-scaling-stroke"
          strokeWidth={1}
          className={line.critical ? 'stroke-critical' : 'stroke-text-muted'}
        />
      ))}
    </svg>
  );
}
