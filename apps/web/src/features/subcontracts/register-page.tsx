import type { SubcontractList } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { SUBCONTRACT_PATH } from './paths';
import { useSubcontracts } from './queries';

type Item = SubcontractList['items'][number];

/** The subcontracts the reader's company employs. No amount is shown here. */
export function SubcontractsPage() {
  const { t } = useTranslation('subcontracts');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const register = useSubcontracts(useSignedInUser(), projectId);

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      {register.error ? (
        <ErrorState
          title={t('errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      ) : null}
      {(!register.error || register.data) && (
        <Register
          projectId={projectId}
          items={register.data?.items ?? []}
          isLoading={register.isPending}
        />
      )}
      {register.data?.truncated && (
        <p role="status" className="mt-2 text-sm text-text-muted">
          {t('truncated', { count: register.data.items.length })}
        </p>
      )}
    </>
  );
}

/** A table from tablet width up; on a phone a list with the same facts. */
function Register({
  projectId,
  items,
  isLoading,
}: {
  readonly projectId: string;
  readonly items: readonly Item[];
  readonly isLoading: boolean;
}) {
  const { t } = useTranslation('subcontracts');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const empty = (
    <EmptyState headingLevel={2} title={t('emptyTitle')} description={t('emptyBody')} />
  );
  const name = (item: Item) => (
    <Link
      to={SUBCONTRACT_PATH}
      params={{ projectId, contractId: item.contractId }}
      className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{item.reference}</bdi>
    </Link>
  );
  const terms = (item: Item) => t(item.hasTerms ? 'terms.recorded' : 'terms.missing');

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (items.length === 0) return empty;
    return (
      <ul
        aria-label={t('caption')}
        className="overflow-hidden rounded-card border border-card-line bg-surface"
      >
        {items.map((item) => (
          <li key={item.contractId} className="border-b border-divider p-3 last:border-b-0">
            {name(item)}
            <p className="break-words">
              <bdi>{item.title}</bdi>
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-muted">
              <span>{terms(item)}</span>
              <span>{t('openCount', { count: item.openBackCharges })}</span>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const columns: readonly DataTableColumn<Item>[] = [
    { key: 'reference', header: t('field.reference'), cell: name },
    { key: 'title', header: t('field.title'), cell: (i) => <bdi>{i.title}</bdi> },
    { key: 'terms', header: t('field.terms'), cell: terms },
    { key: 'open', header: t('field.openCharges'), cell: (i) => i.openBackCharges },
  ];
  return (
    <DataTable
      caption={t('caption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={items}
      getRowId={(item) => item.contractId}
      isLoading={isLoading}
      emptyState={empty}
    />
  );
}
