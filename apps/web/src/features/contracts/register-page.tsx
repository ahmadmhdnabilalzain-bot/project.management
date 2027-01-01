import { CONTRACT_KINDS, type ContractListItem } from '@pm/contracts';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState, ErrorState, PageHeader, Select } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { SearchField } from '../document-control/search-field';
import { CreateDialog } from './create-dialog';
import { useContractRegister } from './contract-queries';
import { useCompanyName } from './contract-text';
import { CONTRACT_PATH } from './paths';
import { CONTRACT_PERMISSIONS } from './permissions';
import { registerRows } from './register-rows';
import { RegisterTable } from './register-table';
import { isNarrowed, readView, type RegisterView } from './register-view';

/** The contract register of a project: who is engaged, and under which contract. */
export function RegisterPage() {
  const { t } = useTranslation('contracts');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const navigate = useNavigate();
  const can = useCan();
  const [isCreating, setCreating] = useState(false);
  const register = useContractRegister(user, projectId);
  const contracts = register.contracts ?? [];
  const rows = registerRows(contracts, view);

  const apply = (next: RegisterView) => {
    void navigate({ to: '.', search: readView(next), replace: true });
  };
  const create = can(CONTRACT_PERMISSIONS.create) && (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      {t('new')}
    </Button>
  );
  const empty = isNarrowed(view) ? (
    <EmptyState
      headingLevel={2}
      title={t('register.noMatchTitle')}
      action={
        <Button
          variant="secondary"
          onClick={() => {
            apply({});
          }}
        >
          {t('views.clear')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      headingLevel={2}
      title={t('register.emptyTitle')}
      description={t('register.emptyBody')}
    />
  );

  return (
    <>
      <PageHeader title={t('title')} actions={create} />
      {register.error ? (
        <ErrorState
          title={t('register.errorTitle')}
          error={register.error}
          onRetry={() => void register.refetch()}
          className="mb-4"
        />
      ) : null}
      {(contracts.length > 0 || isNarrowed(view)) && (
        <Filters view={view} contracts={contracts} onApply={apply} />
      )}
      {(!register.error || contracts.length > 0) && (
        <RegisterTable
          projectId={projectId}
          rows={rows}
          contracts={contracts}
          isLoading={register.isPending}
          empty={empty}
        />
      )}
      {isCreating && (
        <CreateDialog
          projectId={projectId}
          contracts={contracts}
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(contract) => {
            void navigate({ to: CONTRACT_PATH, params: { projectId, contractId: contract.id } });
          }}
        />
      )}
    </>
  );
}

function Filters({
  view,
  contracts,
  onApply,
}: {
  readonly view: RegisterView;
  readonly contracts: readonly ContractListItem[];
  readonly onApply: (next: RegisterView) => void;
}) {
  const { t } = useTranslation('contracts');
  const companyName = useCompanyName();
  const companies = new Map(
    contracts.flatMap((contract) =>
      contract.parties.map((party) => [party.participantId, companyName(party)] as const),
    ),
  );
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <SearchField
        label={t('views.search')}
        applied={view.q ?? ''}
        onApply={(q) => {
          onApply({ ...view, q });
        }}
      />
      <Select
        label={t('views.kind')}
        isLabelHidden
        className="min-w-40 max-sm:w-full"
        value={view.kind ?? ''}
        placeholder={t('views.allKinds')}
        options={CONTRACT_KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
        onChange={(event) => {
          onApply(readView({ ...view, kind: event.target.value }));
        }}
      />
      <Select
        label={t('views.company')}
        isLabelHidden
        className="min-w-48 max-sm:w-full"
        value={view.company ?? ''}
        placeholder={t('views.allCompanies')}
        options={[...companies]
          .map(([value, label]) => ({ value, label }))
          .sort((a, b) => a.label.localeCompare(b.label))}
        onChange={(event) => {
          onApply(readView({ ...view, company: event.target.value }));
        }}
      />
    </div>
  );
}
