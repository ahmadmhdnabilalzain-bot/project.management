import { cx } from './class-names';

/** A placeholder block. Decorative: pair it with `role="status"` text where the user must be told something is loading. */
export function Skeleton({ className }: { readonly className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        'rounded-control bg-surface-muted motion-safe:animate-pulse',
        className ?? 'h-4 w-full',
      )}
    />
  );
}
