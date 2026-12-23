import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { cx } from '../../components/ui/class-names';

export interface Figure {
  readonly id: string;
  readonly label: string;
  /** Already formatted. A figure that is not known is not in the list at all. */
  readonly value: string;
  readonly note?: string;
  readonly isAlert?: boolean;
  /** Where its list is: an address, or a part of this page. */
  readonly to: { readonly path: string; readonly search?: object } | { readonly anchor: string };
}

function Tile({ figure, children }: { readonly figure: Figure; readonly children: ReactNode }) {
  const className = cx(
    'flex h-full min-h-28 flex-col rounded-card border px-4 py-3 shadow-elev-1 transition-colors duration-(--dur-fast) ease-out md:px-5 md:py-4',
    'border-card-line bg-surface hover:border-border',
    // Only the figure and its edge turn: a row of red cards reads as a broken system.
    figure.isAlert && 'border-s-4 border-s-critical',
  );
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

/** The row of figures at the head of a project. Each opens the list it counts. */
export function Figures({
  label,
  figures,
}: {
  readonly label: string;
  readonly figures: readonly Figure[];
}) {
  if (figures.length === 0) return null;
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] md:gap-4"
    >
      {figures.map((figure) => (
        <li key={figure.id}>
          <Tile figure={figure}>
            <span className="text-sm text-text-muted">{figure.label}</span>
            <span
              className={cx(
                'mt-1 text-2xl font-medium tabular-nums md:text-[2rem] md:leading-10',
                figure.isAlert ? 'text-critical' : 'text-ink',
              )}
            >
              {figure.value}
            </span>
            {figure.note && <span className="mt-auto text-sm text-text-muted">{figure.note}</span>}
          </Tile>
        </li>
      ))}
    </ul>
  );
}
