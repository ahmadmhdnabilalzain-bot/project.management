import type { ReactNode } from 'react';
import { cx } from './class-names';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** Each status is a text colour, a line and a tint (docs/design/brand-and-theme.md). */
const tones: Record<BadgeTone, string> = {
  neutral: 'border-divider-strong bg-surface-2 text-text-muted',
  info: 'border-info-line bg-info-tint text-info',
  success: 'border-positive-line bg-positive-tint text-positive',
  warning: 'border-attention-line bg-attention-tint text-attention',
  danger: 'border-critical-line bg-critical-tint text-critical',
};

/** A small mark per status, so the status never rests on colour alone. Decorative: the label says it. */
function ToneMark({ tone }: { readonly tone: BadgeTone }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3.5 shrink-0"
    >
      {tone === 'neutral' && <circle cx="8" cy="8" r="2.5" fill="currentColor" stroke="none" />}
      {tone === 'info' && (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="M8 7.25V11M8 5v.01" />
        </>
      )}
      {tone === 'success' && (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="m5.5 8.25 1.75 1.75 3.25-3.75" />
        </>
      )}
      {tone === 'warning' && <path d="M8 2.5 14 13H2L8 2.5ZM8 6.5v3M8 11.5v.01" />}
      {tone === 'danger' && (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="m6 6 4 4M10 6l-4 4" />
        </>
      )}
    </svg>
  );
}

/** A status pill: a mark and the status in words. Colour only reinforces what the words say. */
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
      className={cx(
        'inline-flex min-h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium',
        tones[tone],
        className,
      )}
    >
      <ToneMark tone={tone} />
      {children}
    </span>
  );
}
