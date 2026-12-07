import type { CartesianModel } from './cartesian-model.js';
import { colourVar, isStrokeMarker, markerPath } from './series-style.js';
import { anchorExtending } from './text-layout.js';
import { svgLabelText, svgText } from './styles.js';
import type { Direction } from './types.js';

const MARKER_RADIUS = 4;
const TICK_LENGTH = 4;
const TICK_LABEL_OFFSET = 16;
const EDGE_ROOM = 30;
const GRID = { stroke: 'var(--color-chart-grid)', strokeWidth: 1 } as const;
const AXIS = { stroke: 'var(--color-chart-axis)', strokeWidth: 1 } as const;

/** Draws a {@link CartesianModel}: grid, axes, area and line series, markers, direct labels, reference lines. */
export function CartesianSvg({
  model,
  dir,
}: {
  readonly model: CartesianModel;
  readonly dir: Direction;
}) {
  const { plot, yAxisSide } = model;
  const axisX = yAxisSide === 'left' ? plot.left : plot.right;
  const tickLabelX = yAxisSide === 'left' ? axisX - TICK_LENGTH - 4 : axisX + TICK_LENGTH + 4;
  const tickAnchor = anchorExtending(yAxisSide === 'left' ? 'left' : 'right', dir);

  return (
    <>
      {model.yTicks.map((tick) => (
        <g key={`y-${tick.position}`}>
          <line x1={plot.left} x2={plot.right} y1={tick.position} y2={tick.position} style={GRID} />
          <text
            x={tickLabelX}
            y={tick.position}
            dy="0.32em"
            direction={dir}
            textAnchor={tickAnchor}
            style={svgText}
          >
            {tick.label}
          </text>
        </g>
      ))}
      <line x1={plot.left} x2={plot.right} y1={plot.bottom} y2={plot.bottom} style={AXIS} />
      <line x1={axisX} x2={axisX} y1={plot.top} y2={plot.bottom} style={AXIS} />
      {model.xTicks.map((tick) => (
        <g key={`x-${tick.position}`}>
          <line
            x1={tick.position}
            x2={tick.position}
            y1={plot.bottom}
            y2={plot.bottom + TICK_LENGTH}
            style={AXIS}
          />
          <text
            x={tick.position}
            y={plot.bottom + TICK_LABEL_OFFSET}
            direction={dir}
            textAnchor="middle"
            style={svgText}
          >
            {tick.label}
          </text>
        </g>
      ))}
      {model.yLabel && (
        <text
          x={model.yLabel.x}
          y={model.yLabel.y}
          direction={dir}
          textAnchor={model.yLabel.anchor}
          style={svgText}
        >
          {model.yLabel.text}
        </text>
      )}
      {model.series.map((series) => {
        const colour = colourVar(series.style.colourIndex);
        const stroked = isStrokeMarker(series.style.marker);
        return (
          <g key={series.id}>
            {series.area && (
              <path d={series.area} style={{ fill: colour, fillOpacity: 0.14, stroke: 'none' }} />
            )}
            <path
              d={series.line}
              strokeDasharray={series.style.dash ?? undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
              style={{ fill: 'none', stroke: colour, strokeWidth: 2.5 }}
            />
            {series.points.map((point) => (
              <path
                key={`${point.x}-${point.y}`}
                d={markerPath(series.style.marker, point.x, point.y, MARKER_RADIUS)}
                style={{
                  fill: stroked ? 'none' : colour,
                  stroke: stroked ? colour : 'var(--color-surface)',
                  strokeWidth: stroked ? 2 : 1,
                }}
              >
                <title>{point.title}</title>
              </path>
            ))}
            {series.endLabel && (
              <text
                x={series.endLabel.x}
                y={series.endLabel.y}
                dy="0.32em"
                direction={dir}
                textAnchor={series.endLabel.anchor}
                style={svgLabelText}
              >
                {series.endLabel.text}
                {series.endLabel.text !== series.endLabel.fullText && (
                  <title>{series.endLabel.fullText}</title>
                )}
              </text>
            )}
          </g>
        );
      })}
      {model.markerLines.map((marker) => {
        const nearStart = marker.position - plot.left < EDGE_ROOM;
        const nearEnd = plot.right - marker.position < EDGE_ROOM;
        const anchor = nearStart
          ? anchorExtending('right', dir)
          : nearEnd
            ? anchorExtending('left', dir)
            : 'middle';
        return (
          <g key={`marker-${marker.x}`}>
            <line
              x1={marker.position}
              x2={marker.position}
              y1={plot.top - 4}
              y2={plot.bottom}
              strokeDasharray="4 3"
              style={{ stroke: 'var(--color-chart-axis)', strokeWidth: 1.5 }}
            />
            <text
              x={marker.position}
              y={plot.top - 8}
              direction={dir}
              textAnchor={anchor}
              style={{ ...svgLabelText, fontWeight: 600 }}
            >
              {marker.label}
            </text>
          </g>
        );
      })}
    </>
  );
}
