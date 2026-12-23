import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '../../../components/ui';
import { useArea } from './context';
import type { MaterialStatus } from './model';

const PICTURES = import.meta.glob<string>('../pictures/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

export function Picture({
  name,
  alt,
  className,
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
      className={`aspect-4/3 w-full rounded-control border border-card-line bg-surface-2 object-cover ${className ?? ''}`}
    />
  );
}

const STATUS_TONE: Record<MaterialStatus, BadgeTone> = {
  approved: 'success',
  approved_with_comments: 'info',
  in_review: 'warning',
  rejected: 'danger',
  superseded: 'neutral',
};

export function StatusPill({ status }: { readonly status: MaterialStatus }) {
  const { t } = useArea();
  return <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>;
}

export type View = 'samples' | 'register' | 'deliveries' | 'stock' | 'longlead';

export interface AreaSearch {
  readonly view?: View;
  readonly item?: string;
  readonly category?: string;
  readonly status?: string;
  readonly q?: string;
}

/** The place in the area lives in the address, so that it can be linked and gone back to. */
export function useAreaSearch(): [AreaSearch, (next: AreaSearch) => void] {
  const search: AreaSearch = useSearch({ strict: false });
  const navigate = useNavigate();
  return [
    search,
    (next) => {
      void navigate({ to: '.', search: next });
    },
  ];
}

/** A link to another place of the area, styled as text. */
export function AreaLink({
  to,
  children,
  className,
  isCurrent = false,
}: {
  readonly isCurrent?: boolean;
  readonly to: AreaSearch;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const [, go] = useAreaSearch();
  const query = new URLSearchParams(to as Record<string, string>).toString();
  return (
    <a
      href={`?${query}`}
      aria-current={isCurrent ? 'page' : undefined}
      className={
        className ??
        'inline-flex min-h-6 items-center font-semibold text-accent-text hover:underline'
      }
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}
