/** What was measured, drawn over the page; while a tool is in hand, the page takes the clicks. */
import type { BoqMeasurement } from '@pm/contracts';
import { useEffect, useRef, type MouseEvent } from 'react';
import { pointAt, type Point } from './draft';
import type { Measure } from './use-measure';

/** A pointer that travelled this far was moving the sheet, not choosing a place. */
const DRAG_PX = 6;
/** The radius of a mark, as a share of the page's longer side. */
const MARK = 0.004;

const path = (points: readonly Point[]) =>
  points.map((point) => `${String(point.x)},${String(point.y)}`).join(' ');

function Shape({
  kind,
  points,
  radius,
  className,
}: {
  readonly kind: BoqMeasurement['kind'] | 'scale';
  readonly points: readonly Point[];
  readonly radius: number;
  readonly className: string;
}) {
  const line = {
    points: path(points),
    vectorEffect: 'non-scaling-stroke' as const,
    strokeWidth: 2,
    fill: 'none',
  };
  return (
    <g className={className}>
      {kind === 'area' && points.length > 2 ? (
        <polygon {...line} fill="currentColor" fillOpacity={0.15} stroke="currentColor" />
      ) : (
        kind !== 'count' && <polyline {...line} stroke="currentColor" />
      )}
      {points.map((point, index) => (
        <circle
          // The points of one outline have no name but their place in it.
          key={index}
          cx={point.x}
          cy={point.y}
          r={radius}
          fill="currentColor"
        />
      ))}
    </g>
  );
}

export function MeasureOverlay({
  measure,
  page,
  onShown,
}: {
  readonly measure: Measure;
  readonly page: number;
  /** The viewer turns the pages: what is listed and drawn follows the one on screen. */
  readonly onShown: (page: number) => void;
}) {
  const down = useRef<{ x: number; y: number }>(undefined);
  const { size, draft, chosenId, measurements } = measure;
  useEffect(() => {
    onShown(page);
  }, [page, onShown]);
  if (!size || page !== measure.page) return null;
  const radius = Math.max(size.width, size.height) * MARK;

  const choose = (event: MouseEvent<HTMLElement>) => {
    const from = down.current;
    down.current = undefined;
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_PX) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    measure.put(
      pointAt(size, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height),
    );
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      <svg
        aria-hidden="true"
        data-testid="measure-overlay"
        viewBox={`0 0 ${String(size.width)} ${String(size.height)}`}
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
      >
        {measurements.map((each) => (
          <Shape
            key={each.id}
            kind={each.kind}
            points={each.points}
            radius={radius}
            className={
              each.id === chosenId
                ? 'text-focus'
                : each.isDeduction
                  ? 'text-critical'
                  : 'text-accent-text'
            }
          />
        ))}
        {draft && (
          <>
            <Shape
              kind={draft.tool}
              points={draft.points}
              radius={radius}
              className="text-attention"
            />
            {draft.cursor && (
              <circle
                cx={draft.cursor.x}
                cy={draft.cursor.y}
                r={radius * 2}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className="text-attention"
              />
            )}
          </>
        )}
      </svg>
      {draft && (
        // For a pointer only: the keys are the sheet's, which holds the focus.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="measure-placing"
          className="pointer-events-auto absolute inset-0 cursor-crosshair"
          onPointerDownCapture={(event) => {
            down.current = { x: event.clientX, y: event.clientY };
          }}
          onClick={choose}
        />
      )}
    </div>
  );
}
