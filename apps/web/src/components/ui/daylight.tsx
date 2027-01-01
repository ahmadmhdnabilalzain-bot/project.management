/**
 * The parts of the Daylight Gallery look that a main page is built of: the slab that acts, the
 * glass pane with a metal edge, the stage ring and the line under it, the yellow bar of what
 * waits, and the framed print. Imported by name, not through the index: a register has no use for
 * them.
 */
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { cx } from './class-names';

/** The one action of a main page: an ink slab with an arrow at its end. */
export function Slab({
  to,
  search,
  children,
}: {
  readonly to: string;
  readonly search?: Readonly<Record<string, string>>;
  readonly children: ReactNode;
}) {
  return (
    <Link
      to={to}
      {...(search && { search })}
      className="flex min-h-14 w-full max-w-md items-center justify-between gap-3 rounded-control border border-transparent bg-accent px-5 font-semibold text-on-accent shadow-elev-2 transition-opacity duration-(--dur-fast) hover:bg-accent-hover"
    >
      <span>{children}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        className="size-6 shrink-0 rtl:-scale-x-100"
      >
        <path d="M4 12h16m-6-6 6 6-6 6" />
      </svg>
    </Link>
  );
}

/** A frosted pane in a metal frame, for the one or two things that matter on a page. */
export function GlassPane({
  className,
  label,
  children,
}: {
  readonly className?: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cx('metal-edge glass glide overflow-hidden rounded-card-lg p-6', className)}
    >
      {children}
    </section>
  );
}

/** What is waiting for the person, with the yellow bar that means just that. */
export function Waits({
  title,
  isWaiting,
  children,
}: {
  readonly title: string;
  readonly isWaiting: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className={cx('text-xl', isWaiting && 'border-s-4 border-now ps-3')}>{title}</h2>
      {children}
    </div>
  );
}

export type StageState = 'done' | 'now' | 'open';

export interface Stage {
  readonly id: string;
  readonly label: string;
  readonly state: StageState;
}

const ARC: Record<StageState, string> = {
  done: 'stroke-text-muted',
  now: 'stroke-now',
  open: 'stroke-divider-strong',
};

/** A ring of equal parts, one a stage, with the stage of now named in its middle. */
export function StageRing({
  stages,
  label,
}: {
  readonly stages: readonly Stage[];
  /** What the ring says, for a person who cannot see it. */
  readonly label: string;
}) {
  const now = stages.find((stage) => stage.state === 'now');
  const part = 360 / stages.length;
  return (
    <div role="img" aria-label={label} className="relative mx-auto size-56">
      <svg
        viewBox="0 0 224 224"
        fill="none"
        strokeWidth="13"
        className="size-full rtl:-scale-x-100"
      >
        {stages.map((stage, index) => (
          <circle
            key={stage.id}
            cx="112"
            cy="112"
            r="100"
            pathLength="360"
            strokeDasharray={`${String(part - 5)} ${String(360 - part + 5)}`}
            strokeDashoffset={-(index * part) - 2.5}
            transform="rotate(-90 112 112)"
            className={ARC[stage.state]}
          />
        ))}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-center text-xl">
        {now?.label}
      </span>
    </div>
  );
}

/** The same stages as a line of words under the ring. */
export function StageLine({ stages }: { readonly stages: readonly Stage[] }) {
  return (
    <ol className="flex justify-between gap-2 border-t border-divider-strong">
      {stages.map((stage) => (
        <li
          key={stage.id}
          aria-current={stage.state === 'now' ? 'step' : undefined}
          className={cx(
            '-mt-px border-t pt-3 text-sm',
            stage.state === 'now' && '-mt-0.5 border-t-4 border-now font-semibold text-ink',
            stage.state === 'done' && 'border-ink text-text-muted',
            stage.state === 'open' && 'border-transparent text-text-muted',
          )}
        >
          {stage.label}
        </li>
      ))}
    </ol>
  );
}

/** A picture in a metal frame, with its caption under it. */
export function Print({
  src,
  alt,
  caption,
}: {
  readonly src: string;
  readonly alt: string;
  readonly caption?: string;
}) {
  return (
    <figure className="flex flex-col gap-2">
      <span className="metal-edge block rounded-panel p-1 shadow-elev-2">
        <img
          src={src}
          alt={alt}
          className="block aspect-[4/3] w-full rounded-control object-cover"
        />
      </span>
      {caption && <figcaption className="text-sm text-text-muted">{caption}</figcaption>}
    </figure>
  );
}
