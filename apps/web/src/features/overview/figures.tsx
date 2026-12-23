import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { cx } from '../../components/ui/class-names';

export interface Figure {
  readonly id: string;
  readonly label: string;
  /** Already formatted. A figure that is not known is not in the list at all. */
  readonly value: string;
  readonly note?: string;
  /** A second figure with its word, beside the first. */
  readonly aside?: string;
  readonly isAsideAlert?: boolean;
  readonly isAlert?: boolean;
  /** Where its list is: an address, or a part of this page. */
  readonly to: { readonly path: string; readonly search?: object } | { readonly anchor: string };
}

/** The few figures a page is judged by stand large; the rest are rows of an index. */
/** What is waiting for the person carries the yellow mark, and nothing else does. */
const WAITING = ['waiting', 'returned', 'due', 'money.decisions'];
/** Each row of the index is filled to its end, whatever the number of cells. */
function spanOf(index: number, count: number): string {
  if (count === 1) return 'sm:col-span-12';
  if (count === 2 || (count === 5 && index < 2)) return 'sm:col-span-6';
  if (count === 3 || count === 6 || (count === 5 && index >= 2)) return 'sm:col-span-4';
  if (count === 7 && index >= 4) return 'sm:col-span-6 xl:col-span-4';
  return 'sm:col-span-6 xl:col-span-3';
}

function Open({
  figure,
  className,
  children,
}: {
  readonly figure: Figure;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const { to } = figure;
  if ('anchor' in to) {
    return (
      <a
        href={`#${to.anchor}`}
        className={className}
        onClick={(event) => {
          // A hash link would fight the router; move to the part directly.
          event.preventDefault();
          const part = document.getElementById(to.anchor);
          part?.focus({ preventScroll: true });
          part?.scrollIntoView({ block: 'start' });
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <Link to={to.path} search={to.search ?? {}} className={className}>
      {children}
    </Link>
  );
}

/**
 * The name, the number and the note each share a row with the cells beside them, so a name that
 * takes two lines on a narrow screen moves every number of its row down with it.
 */
const SHARED_ROWS = 'row-span-3 grid grid-rows-subgrid';
function Cell({ figure, isLarge }: { readonly figure: Figure; readonly isLarge: boolean }) {
  const isWaiting = WAITING.includes(figure.id) && figure.value !== '0';
  return (
    <Open
      figure={figure}
      className={cx('group content-start gap-y-1 py-3 hover:bg-accent-soft', SHARED_ROWS)}
    >
      <span
        className={cx(
          'font-medium text-ink',
          isWaiting && 'border-s-4 border-now ps-2',
          isLarge && 'text-base',
        )}
      >
        {figure.label}
      </span>
      <span className="flex flex-wrap items-baseline gap-x-3">
        <span
          className={cx(
            'font-medium text-ink tabular-nums',
            isLarge ? 'text-4xl 2xl:text-5xl' : 'text-2xl',
          )}
        >
          {figure.value}
        </span>
        {figure.aside && (
          <span
            className={cx(
              'text-sm',
              figure.isAsideAlert ? 'font-medium text-critical' : 'text-text-muted',
            )}
          >
            {figure.aside}
          </span>
        )}
      </span>
      {figure.note && (
        <span
          className={cx(
            'text-sm group-hover:underline',
            figure.isAlert ? 'font-medium text-critical' : 'text-text-muted',
          )}
        >
          {figure.note}
        </span>
      )}
    </Open>
  );
}

/** The figures of a project: those it is judged by stand large. Each opens the list it counts. */
export function Figures({
  label,
  figures,
  exhibits,
}: {
  readonly label: string;
  readonly figures: readonly Figure[];
  /** The ids that stand large, for this side. */
  readonly exhibits: readonly string[];
}) {
  if (figures.length === 0) return null;
  const large = figures.filter((figure) => exhibits.includes(figure.id));
  const rows = figures.filter((figure) => !exhibits.includes(figure.id));
  const largeSpan = ['', 'sm:col-span-12', 'sm:col-span-6', 'sm:col-span-4'][large.length];
  return (
    <ul aria-label={label} className="grid grid-cols-12 gap-x-8">
      {large.map((figure) => (
        <li
          key={figure.id}
          className={cx('col-span-12 mb-6 min-w-0 border-t border-ink', SHARED_ROWS, largeSpan)}
        >
          <Cell figure={figure} isLarge />
        </li>
      ))}
      {rows.map((figure, index) => (
        <li
          key={figure.id}
          className={cx(
            'col-span-12 min-w-0 border-t border-divider-strong',
            SHARED_ROWS,
            spanOf(index, rows.length),
          )}
        >
          <Cell figure={figure} isLarge={false} />
        </li>
      ))}
    </ul>
  );
}
