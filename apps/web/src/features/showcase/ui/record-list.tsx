import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui/button';
import { cx } from '../../../components/ui/class-names';
import { keepTight } from '../../../components/ui/tight';
import { useFormatters } from '../../../i18n/use-formatters';

/** A list longer than this is shown a step at a time on a narrow screen. */
const LONG = 25;
const STEP = 20;
/** Hidden on a narrow screen only: a wide screen and the printed page have every row. */
const HELD_BACK = '[@media_screen_and_(max-width:1023px)]:hidden';
/** One function for ever, so that a row takes the focus once, when it is first shown. */
const takeFocus = (row: HTMLLIElement | null) => row?.focus();

export interface ListColumn<Row> {
  readonly key: string;
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
}

/**
 * A register on a narrow screen: each row as a block, its first column as the title and the rest
 * as labelled values, so that nothing is out of sight to the side. Give it a new `key` when the
 * rows are searched or sorted, to start again from the top.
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
  const { t } = useTranslation('showcase');
  const format = useFormatters();
  const [limit, setLimit] = useState(STEP);
  const [title, ...rest] = columns;
  const isLong = rows.length > LONG;
  const firstNew = isLong && limit > STEP ? limit - STEP : undefined;
  const list = (
    <ul
      aria-label={caption}
      className="flex flex-col divide-y divide-divider rounded-card border border-card-line bg-surface text-text shadow-elev-1"
    >
      {rows.map((row, index) => (
        <li
          key={getRowId(row)}
          {...(index === firstNew ? { ref: takeFocus, tabIndex: -1 } : {})}
          className={cx('flex flex-col gap-2 px-4 py-3', isLong && index >= limit && HELD_BACK)}
        >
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
  return (
    <div className="flex flex-col gap-3">
      {list}
      {isLong && rows.length > limit && (
        <Button
          variant="secondary"
          className="self-center lg:hidden print:hidden"
          onClick={() => {
            setLimit(limit + STEP);
          }}
        >
          {t('showMore', { number: format.number(rows.length - limit) })}
        </Button>
      )}
    </div>
  );
}
