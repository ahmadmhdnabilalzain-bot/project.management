import { useId, useState, type ReactNode } from 'react';
import { ChartDataTable } from './data-table.js';
import { Legend, type LegendEntry } from './legend.js';
import { ChartCanvas, type CanvasSize } from './responsive-canvas.js';
import { visuallyHidden } from './styles.js';
import type { TableModel } from './table-model.js';
import type { ChartLabels, ChartSizing, Direction } from './types.js';

export interface RenderContext extends CanvasSize {
  /** Id of the figcaption, which names the SVG. */
  readonly captionId: string;
  /** A prefix that is unique to this chart, for SVG ids. */
  readonly idBase: string;
}

export interface ChartFigureProps extends ChartSizing {
  /** One sentence that says what the chart shows, for example "Progress is 4.2 points behind plan at 3 Dec". */
  readonly caption: string;
  readonly labels: Pick<ChartLabels, 'showTable' | 'hideTable' | 'legend'>;
  readonly legend: readonly LegendEntry[];
  readonly table: TableModel;
  readonly dir: Direction;
  /** Start with the table open: for a static render such as a report. */
  readonly defaultTableOpen?: boolean;
  readonly render: (context: RenderContext) => ReactNode;
}

/**
 * The accessible frame of every chart (WCAG 1.1.1, the W3C "complex images" pattern):
 * a `figure` whose caption is the short description, an SVG named by that caption with its marks
 * hidden from assistive technology, and the long description as a real table. The table is always
 * in the DOM so a screen reader reads it; the button shows it to everyone else.
 */
export function ChartFigure(props: ChartFigureProps) {
  const { caption, labels, legend, table, dir, defaultTableOpen = false, render } = props;
  const idBase = useId();
  const captionId = `${idBase}-caption`;
  const tableId = `${idBase}-table`;
  const [open, setOpen] = useState(defaultTableOpen);

  return (
    <figure dir={dir} style={{ margin: 0, color: 'var(--color-text)' }}>
      <ChartCanvas
        {...(props.width === undefined ? {} : { width: props.width })}
        {...(props.height === undefined ? {} : { height: props.height })}
        {...(props.aspectRatio === undefined ? {} : { aspectRatio: props.aspectRatio })}
      >
        {(size) => render({ ...size, captionId, idBase })}
      </ChartCanvas>
      <figcaption
        id={captionId}
        style={{
          marginBlockStart: '0.5rem',
          fontSize: 'var(--text-sm)',
          color: 'var(--color-text)',
        }}
      >
        {caption}
      </figcaption>
      <Legend entries={legend} label={labels.legend} idBase={idBase} />
      <button
        type="button"
        aria-expanded={open}
        aria-controls={tableId}
        onClick={() => {
          setOpen((current) => !current);
        }}
        style={{
          marginBlockStart: '0.5rem',
          minBlockSize: 24,
          paddingBlock: '0.25rem',
          paddingInline: '0.5rem',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-control)',
          backgroundColor: 'transparent',
          color: 'var(--color-accent-text)',
          fontFamily: 'inherit',
          fontSize: 'var(--text-sm)',
          cursor: 'pointer',
        }}
      >
        {open ? labels.hideTable : labels.showTable}
      </button>
      <div
        id={tableId}
        {...(open ? { role: 'region', 'aria-labelledby': captionId, tabIndex: 0 } : {})}
        style={
          open
            ? { marginBlockStart: '0.5rem', maxBlockSize: '16rem', overflow: 'auto' }
            : visuallyHidden
        }
      >
        <ChartDataTable model={table} labelledBy={captionId} />
      </div>
    </figure>
  );
}
