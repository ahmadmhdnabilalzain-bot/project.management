import type { ReactNode } from 'react';
import { useId } from 'react';
import { Heading } from '../../components/ui';
import { cx } from '../../components/ui/class-names';

/** A titled block of the overview: a header row with its way on, and rows that reach its edges. */
export function Panel({
  id,
  title,
  aside,
  className,
  children,
}: {
  readonly id?: string;
  readonly title: string;
  readonly aside?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      id={id}
      tabIndex={id === undefined ? undefined : -1}
      aria-labelledby={headingId}
      className={cx(
        'overflow-hidden rounded-card border border-card-line bg-surface shadow-elev-1',
        className,
      )}
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 border-b border-divider px-4 md:px-5">
        <Heading level={2} id={headingId} className="text-lg">
          {title}
        </Heading>
        {aside}
      </div>
      {children}
    </section>
  );
}

export const PANEL_LINK =
  'inline-flex min-h-11 items-center md:min-h-10 text-sm font-medium text-accent-text underline-offset-4 hover:underline max-md:underline';
