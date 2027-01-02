import type { Contract, ContractListItem } from '@pm/contracts';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { useCan } from '../../shell/permissions';
import { useShownProject } from '../../shell/projects';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { EditDialog } from './edit-dialog';
import { useContract, useContractParties, useContractRegister } from './contract-queries';
import { contractName } from './contract-text';
import { DatesCard } from './dates-card';
import { PartiesCard } from './parties-card';
import { CONTRACT_PATH, REGISTER_PATH } from './paths';
import { CONTRACT_PERMISSIONS } from './permissions';
import { ValueCard } from './value-card';

/** The page of the `commercial-terms` module; linked, never imported, so its chunk stays its own. */
const TERMS_PATH = '/projects/$projectId/contracts/$contractId/terms';

/** One contract: what it is, who is on it, what it is worth to its parties and when it ends. */
export function ContractPage() {
  const projectId = useProjectId() ?? '';
  const { contractId = '' }: { contractId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const { data, error, refetch } = useContract(user, projectId, contractId);
  const { t } = useTranslation('contracts');

  if (data) return <ContractRecord key={data.id} projectId={projectId} contract={data} />;
  // Hidden and missing look the same: the server does not say which.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <NotFoundPage />;
  }
  if (error) {
    return (
      <ErrorState title={t('detail.errorTitle')} error={error} onRetry={() => void refetch()} />
    );
  }
  return <Skeleton />;
}

function ContractRecord({
  projectId,
  contract,
}: {
  readonly projectId: string;
  readonly contract: Contract;
}) {
  const { t } = useTranslation('contracts');
  const user = useSignedInUser();
  const can = useCan();
  const isEnabled = useIsModuleEnabled();
  const project = useShownProject();
  const parties = useContractParties(user, projectId, contract.id);
  const register = useContractRegister(user, projectId);
  const [isEditing, setEditing] = useState(false);
  const name = contractName(contract);
  useDocumentTitle(name);

  const isOwn = (role: 'employer' | 'contractor') =>
    parties.data?.some(
      (party) => party.role === role && party.organisationId === project?.organisationId,
    ) ?? false;
  const isOnContract = parties.data?.some(
    (party) => party.organisationId === project?.organisationId,
  );
  // The server decides; this only keeps the buttons from those it would refuse.
  const canWrite =
    can(CONTRACT_PERMISSIONS.edit) && isOwn('employer') && project?.suspended !== true;

  const contracts = register.contracts ?? [];
  const parent = contracts.find((other) => other.id === contract.parentContractId);
  const children = contracts.filter((other) => other.parentContractId === contract.id);
  const link = (other: ContractListItem) => (
    <Link
      to={CONTRACT_PATH}
      params={{ projectId, contractId: other.id }}
      className="inline-flex min-h-6 items-center text-accent-text max-md:min-h-11"
    >
      <bdi className="underline">{other.reference}</bdi>
      <span className="mx-1.5" aria-hidden="true">
        ·
      </span>
      <bdi className="underline">{contractName(other)}</bdi>
    </Link>
  );
  const details = [
    { label: t('detail.reference'), value: <bdi>{contract.reference}</bdi> },
    { label: t('detail.kind'), value: t(`kind.${contract.kind}`) },
    contract.contractForm && {
      label: t('detail.contractForm'),
      value: t(`contractForm.${contract.contractForm}`),
    },
    contract.pricingBasis && {
      label: t('detail.pricingBasis'),
      value: t(`pricingBasis.${contract.pricingBasis}`),
    },
    parent && { label: t('detail.parent'), value: link(parent) },
  ].filter((entry) => !!entry);

  return (
    <>
      <PageHeader
        title={name}
        breadcrumbs={[
          { label: t('title'), to: REGISTER_PATH.replace('$projectId', projectId) },
          { label: contract.reference },
        ]}
        subtitle={
          contract.isPrimary ? (
            <div>
              <Badge tone="info">{t('primary')}</Badge>
            </div>
          ) : undefined
        }
        actions={
          canWrite && (
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(true);
              }}
            >
              {t('detail.edit')}
            </Button>
          )
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <PartiesCard
            projectId={projectId}
            contract={contract}
            parties={parties}
            canWrite={canWrite}
          />
          {contract.kind === 'main' && (
            <DatesCard projectId={projectId} contract={contract} canWrite={canWrite} />
          )}
          {children.length > 0 && (
            <Card title={t('detail.children')}>
              <ul className="divide-y divide-divider">
                {children.map((child) => (
                  <li key={child.id} className="py-1.5">
                    {link(child)}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <Card title={t('detail.title')}>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
              {details.map(({ label, value }) => (
                <div key={label} className="contents">
                  <dt className="text-sm text-text-muted">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {isEnabled('commercial-terms') && project && (isOnContract ?? false) && (
            <Link
              to={TERMS_PATH}
              params={{ projectId, contractId: contract.id }}
              className="inline-flex min-h-11 items-center text-accent-text underline"
            >
              {t('detail.terms')}
            </Link>
          )}
          {can(CONTRACT_PERMISSIONS.viewValue) && (isOwn('employer') || isOwn('contractor')) && (
            <ValueCard projectId={projectId} contractId={contract.id} canWrite={canWrite} />
          )}
        </div>
      </div>
      {isEditing && (
        <EditDialog
          projectId={projectId}
          contract={contract}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </>
  );
}
