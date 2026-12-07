import type { ReactNode } from 'react';

export type HeadingLevel = 1 | 2 | 3 | 4;

/** Level for a heading inside a page section; the page title is level 1. */
export const SECTION_HEADING_LEVEL: HeadingLevel = 2;

/** A heading whose level the page chooses, so the outline stays in order wherever a kit piece is placed. */
export function Heading({
  level,
  id,
  className,
  children,
}: {
  readonly level: HeadingLevel;
  readonly id?: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const Tag = `h${String(level)}` as 'h1' | 'h2' | 'h3' | 'h4';
  return (
    <Tag id={id} className={className}>
      {children}
    </Tag>
  );
}
