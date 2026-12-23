/** A record's page that is not there, and the head every record page shares. */
import type { ReactNode } from 'react';
import { EmptyState } from '../../../../components/ui/empty-state';
import { RecordLink, ShowcaseHeader } from '../../ui';
import { useWords } from '../shared';

export function RecordHeader({
  page,
  pageTitle,
  title,
  reference,
  pills,
}: {
  readonly page: string;
  readonly pageTitle: string;
  readonly title: string;
  readonly reference: string;
  readonly pills?: ReactNode;
}) {
  return (
    <ShowcaseHeader
      title={title}
      breadcrumbs={[{ label: pageTitle, to: `quality-safety/${page}` }, { label: reference }]}
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <span dir="ltr" className="text-text-muted">
            {reference}
          </span>
          {pills}
        </div>
      }
    />
  );
}

export function Missing() {
  const { word } = useWords();
  return <EmptyState title={word('missing')} headingLevel={2} />;
}

/** A record's number as the link to it; numbers read from the left in every language. */
export const reference = (to: string, ref: string) => (
  <RecordLink to={to}>
    <span dir="ltr" className="whitespace-nowrap">
      {ref}
    </span>
  </RecordLink>
);
