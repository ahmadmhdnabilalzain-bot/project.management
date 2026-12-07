import type { ReactNode } from 'react';
import { cx } from './class-names';
import { Heading, SECTION_HEADING_LEVEL, type HeadingLevel } from './heading';
import { InboxIcon } from './icons';

export interface EmptyStateProps {
  readonly title: string;
  readonly description?: string;
  readonly icon?: ReactNode;
  /** A next step, such as a Button or a link. */
  readonly action?: ReactNode;
  readonly headingLevel?: HeadingLevel;
  readonly className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  headingLevel = SECTION_HEADING_LEVEL,
  className,
}: EmptyStateProps) {
  return (
    <div className={cx('flex flex-col items-center gap-3 px-4 py-10 text-center', className)}>
      <span className="text-ink-muted">{icon ?? <InboxIcon />}</span>
      <Heading level={headingLevel} className="text-lg font-semibold">
        {title}
      </Heading>
      {description && <p className="max-w-prose text-ink-muted">{description}</p>}
      {action}
    </div>
  );
}
