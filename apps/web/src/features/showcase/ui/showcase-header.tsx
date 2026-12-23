import { useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { PageHeader, type BreadcrumbItem } from '../../../components/ui/page-header';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { useProjectId } from '../../../shell/use-project-id';
import { AREAS } from '../areas';
import { PreviewMark } from './preview-mark';
import { showcaseHref } from './record-link';

/** The head of every showcase page: the one `h1`, with its "Preview" mark. */
export function ShowcaseHeader({
  subtitle,
  breadcrumbs,
  ...header
}: {
  readonly title: string;
  readonly description?: string;
  readonly subtitle?: ReactNode;
  /** `to` is a showcase address, `<area>/<page>`; leave it out on the current record. */
  readonly breadcrumbs?: readonly BreadcrumbItem[];
}) {
  useDocumentTitle(header.title);
  const projectId = useProjectId() ?? '';
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isMain = AREAS.some((area) =>
    pathname.endsWith(`/preview/${area.id}/${area.pages[0]?.slug ?? ''}`),
  );
  return (
    <PageHeader
      {...header}
      isMain={isMain}
      mark={<PreviewMark />}
      // Boxed, so that a status pill keeps its own width.
      {...(subtitle ? { subtitle: <div>{subtitle}</div> } : {})}
      {...(breadcrumbs
        ? {
            breadcrumbs: breadcrumbs.map(({ label, to }) =>
              to ? { label, to: showcaseHref(projectId, to) } : { label },
            ),
          }
        : {})}
    />
  );
}
