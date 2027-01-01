import type { ReactNode } from 'react';
import { cx } from '../../components/ui/class-names';

export interface PersonRow {
  readonly key: string;
  /** Null: the reader's company does not hold this worker. */
  readonly name: string | null;
  readonly unnamed: string;
  readonly details: readonly ReactNode[];
}

/** One line per person: the name, then where and since when. It reads the same at every width. */
export function PersonList({
  label,
  rows,
}: {
  readonly label: string;
  readonly rows: readonly PersonRow[];
}) {
  return (
    <ul aria-label={label} className="divide-y divide-divider border-y border-divider">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
          <bdi className={cx('font-medium', row.name === null && 'text-text-muted')}>
            {row.name ?? row.unnamed}
          </bdi>
          <span className="flex flex-wrap gap-x-3 text-sm text-text-muted">
            {row.details.map((detail, index) => (
              <bdi key={index}>{detail}</bdi>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}
