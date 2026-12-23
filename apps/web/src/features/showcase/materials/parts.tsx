import { Link } from '@tanstack/react-router';
import { useProjectId } from '../../../shell/use-project-id';
import { type BadgeTone, RecordLink, StatusPill } from '../ui';
import type { Material, MaterialStatus, Submittal } from './model';
import { maySee } from './rules';
import type { Records } from './use-materials';

const PICTURES = import.meta.glob<string>('../pictures/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

export function Picture({
  name,
  alt,
  className = '',
}: {
  readonly name: string;
  readonly alt: string;
  readonly className?: string;
}) {
  return (
    <img
      src={PICTURES[`../pictures/${name}.webp`]}
      alt={alt}
      width={800}
      height={600}
      loading="lazy"
      className={`aspect-4/3 w-full rounded-control border border-card-line bg-surface-2 object-cover ${className}`}
    />
  );
}

const STATUS_TONE: Record<MaterialStatus, BadgeTone> = {
  approved: 'success',
  approved_with_comments: 'info',
  in_review: 'warning',
  returned: 'warning',
  revise: 'danger',
  rejected: 'danger',
  to_be_submitted: 'neutral',
};

/** The number of a submittal, opening the register at that record when the viewer finds it there. */
export function SubmittalLink({
  record,
  isOpen,
}: {
  readonly record: Submittal;
  readonly isOpen: boolean;
}) {
  const projectId = useProjectId() ?? '';
  const number = <bdi dir="ltr">{record.number}</bdi>;
  if (!isOpen) return <span className="whitespace-nowrap">{number}</span>;
  return (
    <Link
      to={`/projects/${encodeURIComponent(projectId)}/document-control/submittals`}
      search={() => ({ view: 'all', q: record.title })}
      className="whitespace-nowrap text-accent-text underline"
    >
      {number}
    </Link>
  );
}

export function MaterialPill({
  status,
  t,
}: {
  readonly status: MaterialStatus;
  readonly t: Records['t'];
}) {
  return <StatusPill tone={STATUS_TONE[status]}>{t(`status.${status}`)}</StatusPill>;
}

/** A material by name: a link to its sample when the viewer may open it, else the name alone. */
export function MaterialName({ id, records }: { readonly id: string; readonly records: Records }) {
  const material: Material | undefined = records.materials.find((m) => m.id === id);
  if (material === undefined) return null;
  const name = <bdi>{records.nameIn(material)}</bdi>;
  return records.viewer && maySee(material, records.viewer) ? (
    // A long name wraps in a card or a narrow column.
    <span className="[&>a]:whitespace-normal">
      <RecordLink to={`materials/samples/${material.id}`}>{name}</RecordLink>
    </span>
  ) : (
    name
  );
}
