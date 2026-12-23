import { keepTight } from '../../../components/ui/tight';
import type { ReactNode } from 'react';

export interface ListColumn<Row> {
  readonly key: string;
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
}

/**
 * A register on a narrow screen: each row as a block, its first column as the title and the rest
 * as labelled values, so that nothing is out of sight to the side.
 */
export function RecordList<Row>({
  caption,
  columns,
  rows,
  getRowId,
}: {
  readonly caption: string;
  readonly columns: readonly ListColumn<Row>[];
  readonly rows: readonly Row[];
  readonly getRowId: (row: Row) => string;
}) {
  const [title, ...rest] = columns;
  return (
    <ul
      aria-label={caption}
      className="flex flex-col divide-y divide-divider rounded-card border border-card-line bg-surface text-text shadow-elev-1"
    >
      {rows.map((row) => (
        <li key={getRowId(row)} className="flex flex-col gap-2 px-4 py-3">
          {title && (
            <p className="font-medium">
              <bdi>{title.cell(row)}</bdi>
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            {rest.map((column) => (
              <div key={column.key} className="min-w-0">
                <dt className="text-text-muted">{column.header}</dt>
                <dd ref={keepTight}>
                  <bdi>{column.cell(row)}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
