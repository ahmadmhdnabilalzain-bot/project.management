import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { physicalDirectionClasses, seriousViolations } from '../../test/axe';
import { renderUi } from '../../test/render-ui';
import { DataTable, type DataTableColumn, type SortState } from './data-table';

interface Row {
  readonly id: string;
  readonly name: string;
  readonly amount: string;
}

const rows: readonly Row[] = [
  { id: '1', name: 'Alpha', amount: '10' },
  { id: '2', name: 'Beta', amount: '20' },
];

const columns: readonly DataTableColumn<Row>[] = [
  { key: 'name', header: 'Name', cell: (row) => row.name, isSortable: true },
  { key: 'amount', header: 'Amount', cell: (row) => row.amount, align: 'end', isSortable: true },
];

const arabicColumns: readonly DataTableColumn<Row>[] = [
  { key: 'name', header: 'الاسم', cell: (row) => row.name, isSortable: true },
  { key: 'amount', header: 'المبلغ', cell: (row) => row.amount, align: 'end' },
];

function table(props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  return (
    <DataTable
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      caption="Records"
      {...props}
    />
  );
}

describe('DataTable', () => {
  it('is_a_semantic_table_named_by_its_caption_with_column_headers', async () => {
    await renderUi(table());
    const grid = screen.getByRole('table', { name: 'Records' });
    expect(
      within(grid)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Name', 'Amount']);
    expect(within(grid).getAllByRole('columnheader')[0]).toHaveAttribute('scope', 'col');
    expect(within(grid).getAllByRole('row')).toHaveLength(rows.length + 1);
    expect(within(grid).getByRole('cell', { name: 'Beta' })).toBeInTheDocument();
  });

  it('puts_the_scrollable_region_in_the_tab_order_with_a_name', async () => {
    await renderUi(table());
    const region = screen.getByRole('region', { name: 'Records' });
    await userEvent.tab();
    expect(region).toHaveFocus();
  });

  it('can_hide_the_caption_visually_but_keep_it_for_screen_readers', async () => {
    await renderUi(table({ isCaptionHidden: true }));
    expect(screen.getByText('Records')).toHaveClass('sr-only');
    expect(screen.getByRole('table', { name: 'Records' })).toBeInTheDocument();
  });

  it('shows_sort_state_with_aria_sort_and_none_on_other_sortable_columns', async () => {
    await renderUi(table({ sort: { key: 'name', direction: 'ascending' } }));
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(screen.getByRole('columnheader', { name: 'Amount' })).toHaveAttribute(
      'aria-sort',
      'none',
    );
  });

  it('does_not_claim_sortability_on_plain_columns', async () => {
    await renderUi(table({ columns: [{ key: 'name', header: 'Name', cell: (row) => row.name }] }));
    expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveAttribute('aria-sort');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks_for_ascending_first_then_toggles_direction_on_the_same_column', async () => {
    const seen: SortState[] = [];
    function Harness() {
      const [sort, setSort] = useState<SortState | undefined>(undefined);
      return table({
        sort,
        onSortChange: (next) => {
          seen.push(next);
          setSort(next);
        },
      });
    }
    await renderUi(<Harness />);

    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    await userEvent.click(screen.getByRole('button', { name: 'Name' }));
    await userEvent.click(screen.getByRole('button', { name: 'Amount' }));

    expect(seen).toEqual([
      { key: 'name', direction: 'ascending' },
      { key: 'name', direction: 'descending' },
      { key: 'amount', direction: 'ascending' },
    ]);
    expect(screen.getByRole('columnheader', { name: 'Amount' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('sorts_from_the_keyboard', async () => {
    const onSortChange = vi.fn();
    await renderUi(table({ onSortChange }));
    screen.getByRole('button', { name: 'Name' }).focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(onSortChange).toHaveBeenCalledTimes(2);
  });

  it('shows_skeleton_rows_a_busy_table_and_a_loading_status_instead_of_data', async () => {
    await renderUi(table({ isLoading: true, loadingRowCount: 2 }));
    const grid = screen.getByRole('table', { name: 'Records' });
    expect(grid).toHaveAttribute('aria-busy', 'true');
    expect(within(grid).getAllByRole('row')).toHaveLength(3);
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  });

  it('shows_a_default_empty_state_when_there_are_no_rows', async () => {
    await renderUi(table({ rows: [] }));
    expect(
      screen.getByRole('heading', { name: 'There are no records to show.' }),
    ).toBeInTheDocument();
  });

  it('shows_a_custom_empty_state_when_given', async () => {
    await renderUi(table({ rows: [], emptyState: <p>No RFIs yet</p> }));
    expect(screen.getByText('No RFIs yet')).toBeInTheDocument();
  });

  it('has_no_serious_axe_violations', async () => {
    await renderUi(table({ sort: { key: 'name', direction: 'descending' } }));
    expect(await seriousViolations()).toEqual([]);
  });
});

describe('DataTable in Arabic (RTL)', () => {
  const arabicTable = () =>
    table({
      columns: arabicColumns,
      caption: 'السجلات',
      sort: { key: 'name', direction: 'ascending' },
      onSortChange: () => undefined,
    });

  it('renders_right_to_left_with_arabic_headers', async () => {
    await renderUi(arabicTable(), { language: 'ar' });
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('table', { name: 'السجلات' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'الاسم' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('aligns_with_logical_classes_so_start_and_end_mirror', async () => {
    await renderUi(arabicTable(), { language: 'ar' });
    expect(screen.getByRole('columnheader', { name: 'الاسم' })).toHaveClass('text-start');
    expect(screen.getByRole('columnheader', { name: 'المبلغ' })).toHaveClass('text-end');
    expect(screen.getByRole('cell', { name: '10' })).toHaveClass('text-end');
  });

  it('uses_no_physical_direction_classes', async () => {
    const { container } = await renderUi(arabicTable(), { language: 'ar' });
    expect(physicalDirectionClasses(container)).toEqual([]);
  });

  it('shows_the_arabic_empty_message_and_has_no_axe_violations', async () => {
    await renderUi(table({ columns: arabicColumns, caption: 'السجلات', rows: [] }), {
      language: 'ar',
    });
    expect(screen.getByRole('heading', { name: 'لا توجد سجلات لعرضها.' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });
});
