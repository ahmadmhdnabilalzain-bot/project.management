import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui/button';
import { cx } from '../../../components/ui/class-names';
import { Dialog } from '../../../components/ui/dialog';
import { STICKY_TOOLS } from '../../../components/ui/sticky-tools';
import { DataTable, type DataTableColumn, type SortState } from '../../../components/ui/data-table';
import { EmptyState } from '../../../components/ui/empty-state';
import { Select } from '../../../components/ui/select';
import { TextField } from '../../../components/ui/text-field';
import { PHONE_QUERY, useMediaQuery } from '../../../components/ui/use-media-query';
import { RecordList } from './record-list';
import { useFormatters } from '../../../i18n/use-formatters';
import {
  optionCounts,
  registerRows,
  type RegisterFilter,
  type RegisterQuery,
  type SortValue,
} from './register-rows';
import { useUrlState } from './url-state';

/** Below this the columns do not fit beside the menu. */
const NARROW_QUERY = '(max-width: 1199px)';

export interface RegisterColumn<Row> extends Omit<DataTableColumn<Row>, 'isSortable'> {
  /** Makes the column sortable. */
  readonly sortBy?: SortValue<Row>;
}

export interface RegisterProps<Row> {
  readonly caption: string;
  readonly rows: readonly Row[];
  readonly getRowId: (row: Row) => string;
  readonly columns: readonly RegisterColumn<Row>[];
  /** What the search box looks in. */
  readonly searchText: (row: Row) => string;
  readonly filters?: readonly RegisterFilter<Row>[];
}

function readSort(value: string | undefined): SortState | undefined {
  const [key, direction] = (value ?? '').split(':');
  return key && (direction === 'ascending' || direction === 'descending')
    ? { key, direction }
    : undefined;
}

/** Search, filters with counts, sort and the table; each view has its own address. */
export function Register<Row>({
  caption,
  rows,
  getRowId,
  columns,
  searchText,
  filters = [],
}: RegisterProps<Row>) {
  const { t } = useTranslation('showcase');
  const format = useFormatters();
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [isFiltering, setFiltering] = useState(false);
  const [state, change] = useUrlState();
  const query: RegisterQuery = {
    text: state['q'] ?? '',
    chosen: state,
    sort: readSort(state['sort']),
  };
  const sortValues = Object.fromEntries(
    columns.flatMap((column) => (column.sortBy ? [[column.key, column.sortBy]] : [])),
  );
  const shown = registerRows(rows, query, filters, searchText, sortValues);
  const isNarrowed = query.text !== '' || filters.some((filter) => state[filter.key]);
  const clear = () => {
    change(Object.fromEntries(['q', ...filters.map((f) => f.key)].map((key) => [key, ''])));
  };

  const chosen = filters.filter((filter) => state[filter.key]).length;
  const close = () => {
    setFiltering(false);
  };
  const selects = filters.map((filter) => {
    const counts = optionCounts(rows, query, filters, searchText, filter);
    return (
      <Select
        key={filter.key}
        label={filter.label}
        value={state[filter.key] ?? ''}
        onChange={(event) => {
          change({ [filter.key]: event.target.value });
        }}
        className="w-full sm:w-52"
        options={[
          { value: '', label: t('all') },
          ...filter.options.map((option) => ({
            value: option.value,
            label: t('optionCount', {
              label: option.label,
              number: format.number(counts.get(option.value) ?? 0),
            }),
          })),
        ]}
      />
    );
  });

  return (
    <div className="flex flex-col gap-3">
      {/* On a phone the filters open in a sheet, so that the row that stays is one line. */}
      <div className={cx('flex flex-wrap items-end gap-3', STICKY_TOOLS)}>
        <TextField
          type="search"
          label={t('search')}
          placeholder={t('searchHint')}
          value={query.text}
          onChange={(event) => {
            change({ q: event.target.value });
          }}
          className="w-full max-md:min-w-0 max-md:flex-1 sm:w-64"
        />
        {!isPhone && selects}
        {isPhone && filters.length > 0 && (
          <Button
            variant="secondary"
            onClick={() => {
              setFiltering(true);
            }}
          >
            {chosen > 0 ? t('filtersCount', { number: format.number(chosen) }) : t('filters')}
          </Button>
        )}
        {isNarrowed && (
          <Button variant="ghost" onClick={clear}>
            {t('clear')}
          </Button>
        )}
      </div>
      {isPhone && (
        <Dialog
          isOpen={isFiltering}
          title={t('filters')}
          onClose={close}
          appliesAtOnce
          footer={<Button onClick={close}>{t('done')}</Button>}
        >
          <div className="flex flex-col gap-3">{selects}</div>
        </Dialog>
      )}
      <p role="status" className="text-sm text-text-muted">
        {t('shown', { shown: format.number(shown.length), total: format.number(rows.length) })}
      </p>
      {isNarrow && shown.length > 0 ? (
        <RecordList
          // A new search, filter or order starts from the top again.
          key={JSON.stringify([query, filters.map((filter) => state[filter.key])])}
          caption={caption}
          columns={columns}
          rows={shown}
          getRowId={getRowId}
        />
      ) : (
        <DataTable
          caption={caption}
          isCaptionHidden
          hasStickyFirstColumn
          columns={columns.map(({ sortBy, cell, ...column }) => ({
            ...column,
            cell: (row: Row) => <bdi>{cell(row)}</bdi>,
            isSortable: sortBy !== undefined,
          }))}
          rows={shown}
          getRowId={getRowId}
          sort={query.sort}
          onSortChange={(next) => {
            change({ sort: `${next.key}:${next.direction}` });
          }}
          emptyState={<EmptyState title={t('noMatch')} headingLevel={2} />}
        />
      )}
    </div>
  );
}
