import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { ChevronIcon } from './icons';

/** A full-width row that takes the person onwards: one of a short list of choices. */
export function ChoiceButton({
  children,
  aside,
  ...button
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className'> & {
  readonly children: ReactNode;
  /** Shown before the chevron, such as "Current". */
  readonly aside?: ReactNode;
}) {
  return (
    <button
      {...button}
      type="button"
      className="flex min-h-14 w-full items-center justify-between gap-3 rounded-card border border-card-line bg-surface px-4 py-3 text-start font-medium shadow-elev-1 transition-colors duration-(--dur-fast) ease-out hover:border-text hover:bg-surface-2 focus-visible:border-text focus-visible:bg-surface-2 aria-[current=true]:border-accent aria-disabled:opacity-60"
    >
      {children}
      <span className="flex shrink-0 items-center gap-2">
        {aside}
        <ChevronIcon className="size-5 shrink-0 text-text-muted rtl:-scale-x-100" />
      </span>
    </button>
  );
}
