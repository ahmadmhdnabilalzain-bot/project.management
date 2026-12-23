import { Badge, type BadgeTone } from '../ui';
import { cx } from '../ui/class-names';

export type DeltaDirection = 'up' | 'down' | 'flat';

export interface KpiDelta {
  /** For example "+3 this week". The words carry the meaning; the arrow and colour only echo it. */
  readonly text: string;
  readonly direction: DeltaDirection;
  readonly tone: BadgeTone;
}

export interface KpiTileProps {
  readonly label: string;
  /** Already formatted for the locale, so Arabic and Latin digits follow the user's setting. */
  readonly value: string;
  readonly unit?: string;
  readonly delta?: KpiDelta;
  /** A status in words, with a mark, for example "Behind plan". */
  readonly status?: { readonly tone: BadgeTone; readonly label: string };
  readonly className?: string;
}

const DELTA_COLOUR: Record<BadgeTone, string> = {
  neutral: 'text-text-muted',
  info: 'text-info',
  success: 'text-positive',
  warning: 'text-attention',
  danger: 'text-critical',
};

const ARROW: Record<DeltaDirection, string> = {
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  flat: 'M3 8h10M9 4l4 4-4 4',
};

/** One KPI: label, value, optional unit, change and status. Plain HTML, so it paints before any chart loads. */
export function KpiTile({ label, value, unit, delta, status, className }: KpiTileProps) {
  return (
    <dl className={cx('flex min-w-0 flex-col gap-1 break-words', className)}>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-2 text-2xl font-semibold text-ink">
        <span className="tabular-nums">{value}</span>
        {unit && <span className="text-base font-normal text-text-muted">{unit}</span>}
      </dd>
      {delta && (
        <dd className={cx('flex items-center gap-1 text-sm', DELTA_COLOUR[delta.tone])}>
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            // The flat arrow points along the reading direction, so it flips in Arabic.
            className={cx('size-4 shrink-0', delta.direction === 'flat' && 'rtl:-scale-x-100')}
          >
            <path d={ARROW[delta.direction]} />
          </svg>
          <span>{delta.text}</span>
        </dd>
      )}
      {status && (
        <dd className="mt-1">
          <Badge tone={status.tone}>{status.label}</Badge>
        </dd>
      )}
    </dl>
  );
}
