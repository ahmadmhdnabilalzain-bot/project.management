/** The names of the two columns and the dates along the top, which stay while the rows scroll. */
import { useMemo } from 'react';
import { cx } from '../../../components/ui/class-names';
import { ticks, type Zoom } from './gantt-rows';
import type { Site } from './page';

export const nameCell =
  'sticky start-0 z-10 flex w-60 shrink-0 items-center border-e border-divider bg-surface px-2 lg:w-96';
export const floatCell = 'ms-auto w-12 shrink-0 text-end text-xs tabular-nums';

export function GanttHeader({
  site,
  zoom,
  axis,
}: {
  readonly site: Site;
  readonly zoom: Zoom;
  readonly axis: {
    readonly from: number;
    readonly to: number;
    readonly px: number;
    readonly width: number;
  };
}) {
  const { t } = site;
  const { from, to, px, width } = axis;
  const at = (day: number) => (day - from) * px;
  const { months, weeks } = useMemo(() => ticks(site, from, to, zoom), [site, from, to, zoom]);
  return (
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
            {t('programme.today', { date: site.planDate(0) })}
          </span>
        </div>
      </div>
    </div>
  );
}
