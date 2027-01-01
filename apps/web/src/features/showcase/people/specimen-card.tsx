/**
 * The picture of a person's identity document in the demo: a plain card of our own design that says
 * SPECIMEN. It copies no official card: no emblem, no official colours, no real number layout, and
 * no picture of a person (initials only). Demo builds only.
 */

export interface SpecimenCardLabels {
  /** For the whole card, read by screen readers: what it is and whose. */
  readonly title: string;
  readonly specimen: string;
  readonly name: string;
  readonly number: string;
  readonly nationality: string;
  readonly expiry: string;
  readonly notADocument: string;
}

export interface SpecimenCardProps {
  readonly labels: SpecimenCardLabels;
  readonly name: string;
  readonly number: string;
  readonly nationality: string;
  readonly expiry: string;
}

export const initialsOf = (name: string): string =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? '')
    .join(' ');

function Field({
  label,
  value,
  ltr,
  className,
}: {
  label: string;
  value: string;
  ltr?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="text-sm font-medium" dir={ltr === true ? 'ltr' : undefined}>
        {value}
      </dd>
    </div>
  );
}

export function SpecimenCard({ labels, name, number, nationality, expiry }: SpecimenCardProps) {
  return (
    <figure
      aria-label={labels.title}
      className="relative w-full max-w-sm overflow-hidden rounded-lg border border-divider bg-surface p-4"
    >
      <p className="text-xs font-semibold tracking-widest text-text-muted">{labels.specimen}</p>
      <div className="mt-3 flex gap-4">
        <div
          aria-hidden="true"
          className="flex size-20 shrink-0 items-center justify-center rounded-md border border-divider text-xl font-semibold text-text-muted"
        >
          {initialsOf(name)}
        </div>
        <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-2">
          <Field label={labels.name} value={name} className="col-span-2" />
          <Field label={labels.number} value={number} ltr />
          <Field label={labels.nationality} value={nationality} />
          <Field label={labels.expiry} value={expiry} />
        </dl>
      </div>
      <figcaption className="mt-3 text-xs text-text-muted">{labels.notADocument}</figcaption>
    </figure>
  );
}
