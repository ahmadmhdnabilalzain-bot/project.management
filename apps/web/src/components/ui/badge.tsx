import type { ReactNode } from 'react';
import { cx } from './class-names';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** The dot takes the status colour; the word is ink, so the status never rests on colour. */
const tones: Record<BadgeTone, string> = {
  neutral: 'bg-grey-500',
  info: 'bg-info',
  success: 'bg-positive',
  warning: 'bg-attention',
  danger: 'bg-critical',
};

/** A status: a dot and the status in words. */
export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  readonly tone?: BadgeTone;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      data-tone={tone}
      className={cx(
        'inline-flex min-h-6 max-w-full items-center gap-2 text-sm font-medium text-ink md:whitespace-nowrap',
        className,
      )}
    >
      <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', tones[tone])} />
      {children}
    </span>
  );
}
