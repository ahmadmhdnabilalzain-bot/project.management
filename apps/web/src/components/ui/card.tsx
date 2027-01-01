import { useId, type ReactNode } from 'react';
import { cx } from './class-names';
import { Heading, SECTION_HEADING_LEVEL, type HeadingLevel } from './heading';

export interface CardProps {
  /** With a title the card is a labelled region. */
  readonly title?: string;
  readonly headingLevel?: HeadingLevel;
  readonly actions?: ReactNode;
  /** What is under the title waits for the reader: the yellow bar that means just that. */
  readonly isWaiting?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

export function Card({
  title,
  headingLevel = SECTION_HEADING_LEVEL,
  actions,
  isWaiting = false,
  className,
  children,
}: CardProps) {
  const titleId = useId();
  const Container = title ? 'section' : 'div';
  return (
    <Container
      aria-labelledby={title ? titleId : undefined}
      className={cx(
        // A section of the ground, under a hairline: not a box.
        'border-t border-card-line pt-4 pb-2 text-text',
        className,
      )}
    >
      {title && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <Heading
            level={headingLevel}
            id={titleId}
            className={cx('text-lg', isWaiting && 'border-s-4 border-now ps-3')}
          >
            {title}
          </Heading>
          {actions}
        </div>
      )}
      {children}
    </Container>
  );
}
