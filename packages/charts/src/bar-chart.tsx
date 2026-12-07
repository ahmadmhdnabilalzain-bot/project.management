import {
  barChartHeight,
  buildBarModel,
  type BarCategory,
  type BarSeriesInput,
} from './bar-model.js';
import { BarPattern } from './bar-pattern.js';
import { ChartFigure } from './chart-figure.js';
import { ChartSvg } from './chart-svg.js';
import { ChartDataError } from './errors.js';
import type { LegendEntry } from './legend.js';
import { MAX_SERIES, colourVar, seriesStyle } from './series-style.js';
import { svgLabelText, svgText } from './styles.js';
import type { TableModel } from './table-model.js';
import type { ChartFormatters, ChartLabels, ChartSizing, Direction } from './types.js';

export interface BarChartProps extends Omit<ChartSizing, 'height' | 'aspectRatio'> {
  readonly caption: string;
  readonly labels: ChartLabels;
  readonly formatters: ChartFormatters;
  readonly dir: Direction;
  readonly categories: readonly BarCategory[];
  /** At most six series, drawn side by side per category. Each differs in colour and pattern. */
  readonly series: readonly BarSeriesInput[];
  readonly formatValue?: (value: number) => string;
  readonly defaultTableOpen?: boolean;
}

function barTable(props: BarChartProps, formatValue: (value: number) => string): TableModel {
  return {
    columns: [props.labels.xAxis, ...props.series.map((s) => s.label)],
    rows: props.categories.map((category, c) => [
      category.label,
      ...props.series.map((s) => {
        const value = s.values[c];
        return value === null || value === undefined ? props.labels.noValue : formatValue(value);
      }),
    ]),
  };
}

/** Horizontal bars, one row per category. Bars grow from the inline-start side, so Arabic mirrors. */
export function BarChart(props: BarChartProps) {
  const { dir, categories, series } = props;
  if (series.length > MAX_SERIES) {
    throw new ChartDataError(
      'CHART_TOO_MANY_SERIES',
      `${series.length} series given, at most ${MAX_SERIES}`,
    );
  }
  if (new Set(series.map((s) => s.id)).size !== series.length) {
    throw new ChartDataError('CHART_DUPLICATE_ID', 'a series id is used twice');
  }
  const formatValue = props.formatValue ?? ((value: number) => props.formatters.number(value));
  const legend: LegendEntry[] = series.map((s, index) => ({
    id: s.id,
    label: s.label,
    style: seriesStyle(index, `series "${s.id}"`),
    kind: 'bar',
  }));
  const height = barChartHeight(categories.length, series.length);

  return (
    <ChartFigure
      caption={props.caption}
      labels={props.labels}
      legend={legend}
      table={barTable(props, formatValue)}
      dir={dir}
      height={height}
      {...(props.defaultTableOpen === undefined
        ? {}
        : { defaultTableOpen: props.defaultTableOpen })}
      {...(props.width === undefined ? {} : { width: props.width })}
      render={({ width, captionId, idBase }) => {
        const model = buildBarModel({ width, height, dir, categories, series, formatValue });
        const { plot } = model;
        return (
          <ChartSvg width={width} height={height} captionId={captionId}>
            <defs>
              {series.map((s, index) => (
                <BarPattern key={s.id} id={`${idBase}-bar-${index}`} index={index} />
              ))}
            </defs>
            {model.valueTicks.map((tick) => (
              <g key={tick.position}>
                <line
                  x1={tick.position}
                  x2={tick.position}
                  y1={plot.top}
                  y2={plot.bottom}
                  style={{ stroke: 'var(--color-chart-grid)', strokeWidth: 1 }}
                />
                <text
                  x={tick.position}
                  y={plot.bottom + 16}
                  direction={dir}
                  textAnchor="middle"
                  style={svgText}
                >
                  {tick.label}
                </text>
              </g>
            ))}
            <line
              x1={model.zeroX}
              x2={model.zeroX}
              y1={plot.top}
              y2={plot.bottom}
              style={{ stroke: 'var(--color-chart-axis)', strokeWidth: 1 }}
            />
            {model.rows.map((row) => (
              <g key={row.id}>
                <text
                  x={row.labelX}
                  y={row.labelY}
                  dy="0.32em"
                  direction={dir}
                  textAnchor={row.labelAnchor}
                  style={svgLabelText}
                >
                  {row.label}
                  {row.label !== row.fullLabel && <title>{row.fullLabel}</title>}
                </text>
                {row.bars.map((bar) => (
                  <g key={bar.seriesId}>
                    <rect
                      x={bar.x}
                      y={bar.y}
                      width={bar.width}
                      height={bar.height}
                      style={{
                        fill: `url(#${idBase}-bar-${bar.seriesIndex})`,
                        stroke: colourVar(bar.seriesIndex),
                        strokeWidth: 1,
                      }}
                    />
                    <text
                      x={bar.valueLabel.x}
                      y={bar.y + bar.height / 2}
                      dy="0.32em"
                      direction={dir}
                      textAnchor={bar.valueLabel.anchor}
                      style={svgLabelText}
                    >
                      {bar.valueLabel.text}
                    </text>
                  </g>
                ))}
              </g>
            ))}
          </ChartSvg>
        );
      }}
    />
  );
}
