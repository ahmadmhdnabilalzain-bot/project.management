import type { ReactNode } from 'react';

/** The SVG shell: named by the figcaption, marks hidden so a screen reader hears the summary once. */
export function ChartSvg({
  width,
  height,
  captionId,
  children,
}: {
  readonly width: number;
  readonly height: number;
  readonly captionId: string;
  readonly children: ReactNode;
}) {
  return (
    <svg
      role="img"
      aria-labelledby={captionId}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      style={{ display: 'block', maxInlineSize: '100%', blockSize: 'auto', overflow: 'visible' }}
    >
      <g aria-hidden="true">{children}</g>
    </svg>
  );
}
