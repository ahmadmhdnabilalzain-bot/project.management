import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { cx } from '../../../components/ui/class-names';
import { useProjectId } from '../../../shell/use-project-id';

export const showcaseHref = (projectId: string, ref: string): string =>
  `/projects/${encodeURIComponent(projectId)}/preview/${ref}`;

/** A link to a record or a page of the showcase, by `<area>/<page>[/<record id>]`. */
export function RecordLink({
  to,
  children,
  isWrapping = false,
}: {
  readonly to: string;
  readonly children: ReactNode;
  /** For a calendar day or a narrow column, where a long name takes a second line. */
  readonly isWrapping?: boolean;
}) {
  const projectId = useProjectId() ?? '';
  return (
    <Link
      to={showcaseHref(projectId, to)}
      className={cx(
        'text-accent-text underline', // A long name takes a second line on a phone, so that the page never slides sideways.
        !isWrapping && 'md:whitespace-nowrap',
      )}
    >
      <bdi>{children}</bdi>
    </Link>
  );
}
