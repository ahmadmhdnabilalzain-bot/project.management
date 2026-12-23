import { useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from './class-names';
import { keepTight } from './tight';
import { useStacked } from './use-stacked';
import { EmptyState } from './empty-state';
import { SortIcon } from './icons';
import { Skeleton } from './skeleton';

export type SortDirection = 'ascending' | 'descending';

export interface SortState {
  readonly key: string;
  readonly direction: SortDirection;
}

export interface DataTableColumn<Row> {
  readonly key: string;
  /** Translated header text. */
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
  readonly isSortable?: boolean;
  /** `end` is for numbers and money; it mirrors in RTL. */
  readonly align?: 'start' | 'end';
  /** Classes of the header and every cell, such as one that hides the column on a narrow screen. */
  readonly className?: string;
}

export interface DataTableProps<Row> {
  readonly columns: readonly DataTableColumn<Row>[];
  readonly rows: readonly Row[];
  readonly getRowId: (row: Row) => string;
  /** Names the table for assistive technology. Shown unless `isCaptionHidden`. */
  readonly caption: string;
  readonly isCaptionHidden?: boolean;
  /** Controlled sorting: the table shows the state and reports clicks; the caller sorts (usually on the server). */
  readonly sort?: SortState | undefined;
  readonly onSortChange?: (next: SortState) => void;
  readonly isLoading?: boolean;
  readonly loadingRowCount?: number;
  /** Shown when there are no rows. Defaults to a generic message. */
  readonly emptyState?: ReactNode;
  /** Keeps the first column in view while the others scroll sideways. */
  readonly hasStickyFirstColumn?: boolean;
  /** Below the table, inside its frame: a count and a "load more" button, say. */
  readonly footer?: ReactNode;
}

const DEFAULT_LOADING_ROWS = 3;

function nextSort(current: SortState | undefined, key: string): SortState {
  return {
    key,
    direction:
      current?.key === key && current.direction === 'ascending' ? 'descending' : 'ascending',
  };
}

export function DataTable<Row>({
  columns,
  rows,
  getRowId,
  caption,
  isCaptionHidden = false,
  sort,
  onSortChange,
  isLoading = false,
  loadingRowCount = DEFAULT_LOADING_ROWS,
  emptyState,
  hasStickyFirstColumn = false,
  footer,
}: DataTableProps<Row>) {
  const { t } = useTranslation(['ui', 'common']);
  const captionId = useId();
  // A register of many columns gives up a little room between them before it cuts one off.
  const pad = columns.length > 7 ? 'px-2' : 'px-3';
  const region = useRef<HTMLDivElement>(null);
  const isStacked = useStacked(region);
  const alignClass = (column: DataTableColumn<Row>): string =>
    column.align === 'end' ? 'text-end' : 'text-start';
  const stickyClass = (index: number, surface: string): string | false =>
    hasStickyFirstColumn && index === 0 && cx('sticky start-0', surface);

  return (
    // A scrollable region must be keyboard-focusable (WCAG 2.1.1), and it is named by the caption.
    <div
      ref={region}
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="overflow-x-auto border-b border-divider-strong text-text"
    >
      <table
        className={cx('w-full border-collapse text-sm', isStacked && 'stack-rows')}
        aria-busy={isLoading ? true : undefined}
      >
        <caption
          id={captionId}
          className={cx('text-start text-lg font-medium', isCaptionHidden ? 'sr-only' : 'p-3')}
        >
          {caption}
        </caption>
        <thead className="border-b border-ink">
          <tr>
            {columns.map((column, index) => {
              const direction = sort?.key === column.key ? sort.direction : undefined;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={column.isSortable ? (direction ?? 'none') : undefined}
                  className={cx(
                    pad,
                    'py-2 text-xs font-medium text-text-faint',
                    alignClass(column),
                    column.className,
                    stickyClass(index, 'bg-canvas'),
                  )}
                >
                  {column.isSortable && onSortChange ? (
                    <button
                      type="button"
                      className="inline-flex min-h-6 items-center gap-1 font-medium"
                      onClick={() => {
                        onSortChange(nextSort(sort, column.key));
                      }}
                    >
                      {column.header}
                      <SortIcon direction={direction ?? 'none'} />
                    </button>
                  ) : direction ? (
                    // A fixed order: stated, with nothing to press.
                    <span className="inline-flex items-center gap-1">
                      {column.header}
                      <SortIcon direction={direction} />
                    </span>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {isLoading &&
            Array.from({ length: loadingRowCount }, (_, rowIndex) => (
              <tr key={`loading-${String(rowIndex)}`} className="border-t border-divider">
                {columns.map((column) => (
                  <td key={column.key} className={cx('px-3 py-3', column.className)}>
                    <Skeleton />
                  </td>
                ))}
              </tr>
            ))}
          {!isLoading &&
            rows.map((row) => (
              <tr key={getRowId(row)} className="border-t border-divider hover:bg-surface">
                {columns.map((column, index) => (
                  <td
                    key={column.key}
                    ref={keepTight}
                    data-label={column.header}
                    className={cx(
                      pad,
                      'py-3',
                      alignClass(column),
                      column.className,
                      stickyClass(index, 'bg-canvas'),
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          {!isLoading && rows.length === 0 && (
            <tr className="border-t border-divider">
              <td colSpan={columns.length}>
                {emptyState ?? <EmptyState title={t('ui:table.empty')} headingLevel={3} />}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {footer && <div className="border-t border-divider p-3">{footer}</div>}
      {isLoading && (
        <p role="status" className="sr-only">
          {t('common:loading')}
        </p>
      )}
    </div>
  );
}
