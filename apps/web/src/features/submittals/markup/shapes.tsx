/**
 * Marks as drawn, in sheet units (the shorter side of the page is 1000). Line widths and letters
 * follow the paper, so a mark looks the same against the drawing at every zoom.
 */
import { MARKUP_DRAWING, type MarkupAnnotation, type MarkupColour } from '@pm/contracts';
import { useLayoutEffect, useRef, useState } from 'react';
import { arrowHead, cloudPath, rectToSheet, toSheet, type SheetSize } from './geometry';

export const LINE = MARKUP_DRAWING.line;
const TEXT = MARKUP_DRAWING.text;

/** Written out whole, so that the stylesheet holds each of them. */
export const COLOUR: Record<MarkupColour, string> = {
  'markup-1': 'var(--color-markup-1)',
  'markup-2': 'var(--color-markup-2)',
  'markup-3': 'var(--color-markup-3)',
  'markup-4': 'var(--color-markup-4)',
  'markup-5': 'var(--color-markup-5)',
  'markup-6': 'var(--color-markup-6)',
};

/**
 * The words of a note in a frame as wide as they are: a wrapped text would otherwise keep the whole
 * width of its box, and wash out more of the drawing than it covers.
 */
function Lettering({
  rect: [x, y, width, height],
  text,
  colour,
}: {
  readonly rect: readonly [number, number, number, number];
  readonly text: string;
  readonly colour: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [fitted, setFitted] = useState<number>();
  useLayoutEffect(() => {
    const inner = words.current?.firstChild;
    const range = document.createRange();
    if (!inner || !box.current || typeof range.getClientRects !== 'function') return;
    range.selectNodeContents(inner);
    const lines = [...range.getClientRects()];
    const shown = box.current.getBoundingClientRect().width;
    if (lines.length === 0 || shown <= 0) return;
    const across =
      Math.max(...lines.map((line) => line.right)) - Math.min(...lines.map((line) => line.left));
    // Screen pixels to sheet units, with a unit to spare so that no word moves down a line.
    setFitted(Math.ceil((across * width) / shown + 2 * (TEXT.paddingX + TEXT.border)) + 1);
  }, [text, width]);

  return (
    <foreignObject x={x} y={y} width={width} height={height}>
      <div ref={box} dir="auto" className="size-full overflow-hidden">
        <span
          ref={words}
          style={{
            color: colour,
            borderColor: colour,
            fontSize: TEXT.size,
            lineHeight: TEXT.lineHeight,
            borderWidth: TEXT.border,
            padding: `${String(TEXT.paddingY)}px ${String(TEXT.paddingX)}px`,
            width: fitted,
          }}
          className="box-border inline-block max-w-full border-solid bg-paper/60 font-medium break-words whitespace-pre-wrap"
        >
          {text}
        </span>
      </div>
    </foreignObject>
  );
}

export function MarkShape({
  mark,
  size,
  colour,
}: {
  readonly mark: MarkupAnnotation;
  readonly size: SheetSize;
  readonly colour: MarkupColour;
}) {
  const ink = COLOUR[colour];
  const line = {
    stroke: ink,
    strokeWidth: LINE,
    fill: 'none',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  if (mark.kind === 'pen') {
    const points = mark.geometry.points.map((point) => toSheet(point, size).join(','));
    return <polyline points={points.join(' ')} {...line} />;
  }
  if (mark.kind === 'arrow') {
    const from = toSheet(mark.geometry.from, size);
    const to = toSheet(mark.geometry.to, size);
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const head = Math.min(MARKUP_DRAWING.arrowHead, length * 0.6);
    // The line stops inside the head, so that the tip stays sharp.
    const short = length === 0 ? 0 : (head * 0.7) / length;
    return (
      <>
        <line
          x1={from[0]}
          y1={from[1]}
          x2={to[0] - (to[0] - from[0]) * short}
          y2={to[1] - (to[1] - from[1]) * short}
          {...line}
        />
        <polygon points={arrowHead(from, to, head)} fill={ink} />
      </>
    );
  }
  const rect = rectToSheet(mark.geometry.rect, size);
  const [x, y, width, height] = rect;
  if (mark.kind === 'highlight') {
    return (
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={ink}
        fillOpacity={MARKUP_DRAWING.highlightOpacity}
      />
    );
  }
  if (mark.kind === 'rectangle') {
    return <rect x={x} y={y} width={width} height={height} {...line} />;
  }
  if (mark.kind === 'cloud') {
    return <path d={cloudPath(rect, MARKUP_DRAWING.cloudRadius)} {...line} />;
  }
  if (mark.kind === 'callout') {
    const target = toSheet(mark.geometry.target, size);
    return (
      <>
        <line x1={x + width / 2} y1={y + height / 2} x2={target[0]} y2={target[1]} {...line} />
        <circle cx={target[0]} cy={target[1]} r={LINE * 1.5} fill={ink} />
        <Lettering rect={rect} text={mark.text} colour={ink} />
      </>
    );
  }
  return <Lettering rect={rect} text={mark.text} colour={ink} />;
}
