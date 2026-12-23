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
  /** The one figure the person acts on: it is given more room. */
  readonly isPrimary?: boolean;
  /** Where its list is: an address, or a part of this page. */
  readonly to: { readonly path: string; readonly search?: object } | { readonly anchor: string };
}

function Tile({ figure, children }: { readonly figure: Figure; readonly children: ReactNode }) {
  const className = cx(
    'flex h-full min-h-24 flex-col rounded-card border px-4 py-3 shadow-elev-1 transition-colors duration-(--dur-fast) ease-out md:px-5 md:py-3',
    // What the person has to act on stands apart, in the tone of "your turn".
    figure.isPrimary
      ? 'border-accent-line bg-accent-soft hover:border-accent'
      : 'border-card-line bg-surface hover:border-border',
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
    <ul aria-label={label} className="flex flex-wrap gap-3 md:gap-4">
      {figures.map((figure) => (
        <li
          key={figure.id}
          className={cx(
            'min-w-0',
            figure.isPrimary ? 'grow-[2] basis-full lg:basis-64' : 'grow basis-36',
          )}
        >
          <Tile figure={figure}>
            <span
              className={figure.isPrimary ? 'font-medium text-text' : 'text-sm text-text-muted'}
            >
              {figure.label}
            </span>
            <span
              className={cx(
                'mt-1 font-medium tabular-nums',
                figure.isPrimary ? 'text-[2.75rem] leading-12' : 'text-2xl',
                figure.isAlert ? 'text-critical' : 'text-ink',
              )}
            >
              {figure.value}
            </span>
            {figure.note && <span className="text-sm text-text-muted">{figure.note}</span>}
          </Tile>
        </li>
      ))}
    </ul>
  );
}
