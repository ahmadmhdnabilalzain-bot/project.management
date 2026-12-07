import type { CSSProperties } from 'react';
import type { TableModel } from './table-model.js';

const cell: CSSProperties = {
  padding: '0.375rem 0.75rem',
  borderBlockEnd: '1px solid var(--color-divider)',
  textAlign: 'start',
  unicodeBidi: 'isolate',
};

const numeric: CSSProperties = { ...cell, textAlign: 'end', fontVariantNumeric: 'tabular-nums' };

/** The text alternative to a chart: the same numbers, as a real table with row and column headers. */
export function ChartDataTable({
  model,
  labelledBy,
}: {
  readonly model: TableModel;
  readonly labelledBy: string;
}) {
  return (
    <table
      aria-labelledby={labelledBy}
      style={{
        inlineSize: '100%',
        borderCollapse: 'collapse',
        color: 'var(--color-text)',
        fontSize: 'var(--text-sm)',
      }}
    >
      <thead>
        <tr>
          {model.columns.map((column, index) => (
            <th
              key={column}
              scope="col"
              style={{
                ...(index === 0 ? cell : numeric),
                backgroundColor: 'var(--color-surface-2)',
                borderBlockEnd: '1px solid var(--color-divider-strong)',
                fontWeight: 600,
              }}
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {model.rows.map((row) => (
          <tr key={row[0]}>
            {row.map((value, index) =>
              index === 0 ? (
                <th key={value} scope="row" style={{ ...cell, fontWeight: 500 }}>
                  {value}
                </th>
              ) : (
                <td key={model.columns[index]} style={numeric}>
                  {value}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
