import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useProjectId } from '../../../shell/use-project-id';

export const showcaseHref = (projectId: string, ref: string): string =>
  `/projects/${encodeURIComponent(projectId)}/preview/${ref}`;

/** A link to a record or a page of the showcase, by `<area>/<page>[/<record id>]`. */
export function RecordLink({
  to,
  children,
}: {
  readonly to: string;
  readonly children: ReactNode;
}) {
  const projectId = useProjectId() ?? '';
  return (
    <Link to={showcaseHref(projectId, to)} className="whitespace-nowrap text-accent-text underline">
      <bdi>{children}</bdi>
    </Link>
  );
}
