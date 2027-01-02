import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isRefusal } from '../../api/errors';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  type DataTableColumn,
} from '../../components/ui';
import type { Company } from '@pm/contracts';
import { useCompanyCan } from '../../shell/company-permissions';
import { useRefusableTitle } from '../../shell/use-refusable-title';
import { useSignedInUser } from '../auth/session-context';
import { CompanyDialog } from './company-dialog';
import { useCompanyName } from './company-name';
import { useCompanies } from './queries';
import { SetupTabs } from './setup-tabs';
import { NotFoundPage } from '../../routes/not-found-page';

export function CompaniesPage() {
  const { t } = useTranslation(['setup', 'shell']);
  const can = useCompanyCan();
  const nameOf = useCompanyName();
  const companies = useCompanies(useSignedInUser());
  useRefusableTitle(t('companies.title'), companies.error);
  const [isAdding, setAdding] = useState(false);

  const mayAdd = can('organisation:create');
  const addButton = mayAdd && (
    <Button
      onClick={() => {
        setAdding(true);
      }}
    >
      {t('companies.add')}
    </Button>
  );

  const columns: readonly DataTableColumn<Company>[] = [
    {
      key: 'name',
      header: t('companies.name'),
      cell: (company) => (
        <span className="flex flex-wrap items-center gap-2">
          <Link to={`/set-up/companies/${company.id}`} className="underline">
            <bdi>{nameOf(company)}</bdi>
          </Link>
          {company.isHost && <Badge tone="info">{t('companies.host')}</Badge>}
        </span>
      ),
    },
    {
      key: 'types',
      header: t('companies.types'),
      cell: (company) => company.partyTypes.map((type) => t(`shell:partyType.${type}`)).join(' · '),
    },
    {
      key: 'access',
      header: t('companies.access'),
      cell: (company) => t(company.canSignIn ? 'companies.canSignIn' : 'companies.recordOnly'),
    },
  ];

  if (isRefusal(companies.error)) return <NotFoundPage />;

  return (
    <>
      <SetupTabs />
      <PageHeader title={t('companies.title')} isMain actions={addButton} />
      {companies.error && companies.data === undefined ? (
        <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />
      ) : (
        <DataTable
          caption={t('companies.caption')}
          isCaptionHidden
          columns={columns}
          rows={companies.data ?? []}
          getRowId={(company) => company.id}
          isLoading={companies.isPending}
          emptyState={
            <EmptyState
              title={t('companies.empty')}
              headingLevel={2}
              {...(mayAdd ? { description: t('companies.emptyNext'), action: addButton } : {})}
            />
          }
        />
      )}
      {isAdding && (
        <CompanyDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </>
  );
}
