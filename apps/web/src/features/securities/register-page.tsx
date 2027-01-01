import type { BondList, PolicyList } from '@pm/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { ShortBadge, StandingBadge } from './badges';
import { CreateDialog } from './create-dialog';
import { useSecurityList } from './queries';
import { FAMILY_PATHS, isBond, type Family } from './securities';

type Item = BondList['items'][number] | PolicyList['items'][number];

export const BondsPage = () => <RegisterPage family="bonds" />;
export const InsurancePage = () => <RegisterPage family="insurance" />;

/** What is held under the reader's contracts, the nearest expiry first. No amount is shown here. */
function RegisterPage({ family }: { readonly family: Family }) {
  const { t } = useTranslation('securities');
  useDocumentTitle(t(`${family}.title`));
  const projectId = useProjectId() ?? '';
  const register = useSecurityList(useSignedInUser(), projectId, family);
  const navigate = useNavigate();
  const [isCreating, setCreating] = useState(false);
  // The server offers contracts only to who may record under one.
  const choices = register.data?.contractChoices ?? [];
  const create = choices.length > 0 && (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      {t(`${family}.new`)}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t(`${family}.title`)}
        description={t(`${family}.intro`)}
        actions={create}
      />
      {register.error ? (
        <ErrorState
          title={t(`${family}.errorTitle`)}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      ) : null}
      {(!register.error || register.data) && (
        <Register
          family={family}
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
      {isCreating && (
        <CreateDialog
          family={family}
          projectId={projectId}
          contracts={choices}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(id) => {
            void navigate({
              to: FAMILY_PATHS[family].record,
              params: { projectId, bondId: id, policyId: id },
            });
          }}
        />
      )}
    </>
  );
}

/** A table from tablet width up; on a phone a list with the same facts. */
function Register({
  family,
  projectId,
  items,
  isLoading,
}: {
  readonly family: Family;
  readonly projectId: string;
  readonly items: readonly Item[];
  readonly isLoading: boolean;
}) {
  const { t } = useTranslation('securities');
  const format = useFormatters();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const empty = (
    <EmptyState
      headingLevel={2}
      title={t(`${family}.emptyTitle`)}
      description={t(`${family}.emptyBody`)}
    />
  );
  const name = (item: Item) => (
    <Link
      to={FAMILY_PATHS[family].record}
      params={{ projectId, bondId: item.id, policyId: item.id }}
      className="inline-flex min-h-6 items-center font-medium text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{isBond(item) ? item.issuerName : item.insurerName}</bdi>
    </Link>
  );
  const type = (item: Item) => (isBond(item) ? t(`kind.${item.kind}`) : t(`class.${item.class}`));
  const expires = (item: Item) => format.date(new Date(item.expiresOn));
  const standing = (item: Item) => (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
      <StandingBadge item={item} />
      {item.short && <ShortBadge />}
    </span>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (items.length === 0) return empty;
    return (
      <ul
        aria-label={t(`${family}.caption`)}
        className="overflow-hidden rounded-card border border-card-line bg-surface"
      >
        {items.map((item) => (
          <li key={item.id} className="border-b border-divider p-3 last:border-b-0">
            {name(item)}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {standing(item)}
              <span className="text-sm text-text-muted">{type(item)}</span>
              <bdi className="text-sm text-text-muted">{item.contractReference}</bdi>
              <span className="text-sm text-text-muted">{expires(item)}</span>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  const columns: readonly DataTableColumn<Item>[] = [
    { key: 'name', header: t(`${family}.by`), cell: name },
    { key: 'type', header: t(`${family}.type`), cell: type },
    { key: 'contract', header: t('field.contract'), cell: (i) => <bdi>{i.contractReference}</bdi> },
    { key: 'expires', header: t('field.expiresOn'), cell: expires },
    { key: 'status', header: t('field.status'), cell: standing },
  ];
  return (
    <DataTable
      caption={t(`${family}.caption`)}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={items}
      getRowId={(item) => item.id}
      isLoading={isLoading}
      emptyState={empty}
    />
  );
}
