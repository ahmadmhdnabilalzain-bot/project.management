import { useId, type ReactNode } from 'react';
import { cx } from './class-names';
import { Heading, SECTION_HEADING_LEVEL, type HeadingLevel } from './heading';

export interface CardProps {
  /** With a title the card is a labelled region. */
  readonly title?: string;
  readonly headingLevel?: HeadingLevel;
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

export function Card({
  title,
  headingLevel = SECTION_HEADING_LEVEL,
  actions,
  className,
  children,
}: CardProps) {
  const titleId = useId();
  const Container = title ? 'section' : 'div';
  return (
    <Container
      aria-labelledby={title ? titleId : undefined}
      className={cx('rounded-card border border-line bg-surface p-4 shadow-xs', className)}
    >
      {title && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <Heading level={headingLevel} id={titleId} className="text-lg font-semibold">
            {title}
          </Heading>
          {actions}
        </div>
      )}
      {children}
    </Container>
  );
}
