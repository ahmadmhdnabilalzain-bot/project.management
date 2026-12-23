import type { ReactNode } from 'react';
import { PageHeader, type BreadcrumbItem } from '../../../components/ui/page-header';
import { useDocumentTitle } from '../../../shell/use-document-title';
import { PreviewMark } from './preview-mark';

/** The head of every showcase page: the one `h1`, with its "Preview" mark. */
export function ShowcaseHeader(props: {
  readonly title: string;
  readonly description?: string;
  readonly subtitle?: ReactNode;
  readonly breadcrumbs?: readonly BreadcrumbItem[];
}) {
  useDocumentTitle(props.title);
  return <PageHeader {...props} mark={<PreviewMark />} />;
}
