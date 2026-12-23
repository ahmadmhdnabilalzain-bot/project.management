import {
  CONTRACT_ROLES,
  CONTRACTING_ROLES,
  type Contract,
  type ContractPartyView,
  type ContractRole,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Select, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import {
  useAddParty,
  usePartyChoices,
  useRemoveParty,
  type useContractParties,
} from './contract-queries';
import { useCompanyName } from './contract-text';
import { FormDialog } from './form-dialog';

/** Roles given after a contract exists; the employer and the contractor never change. */
const ADDABLE = CONTRACT_ROLES.filter(
  (role) => !(CONTRACTING_ROLES as readonly ContractRole[]).includes(role),
);

interface PartiesCardProps {
  readonly projectId: string;
  readonly contract: Contract;
  readonly parties: ReturnType<typeof useContractParties>;
  readonly canWrite: boolean;
}

export function PartiesCard({ projectId, contract, parties, canWrite }: PartiesCardProps) {
  const { t } = useTranslation('contracts');
  const companyName = useCompanyName();
  const [isAdding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ContractPartyView>();
  const ordered = [...(parties.data ?? [])].sort(
    (a, b) => CONTRACT_ROLES.indexOf(a.role) - CONTRACT_ROLES.indexOf(b.role),
  );

  return (
    <Card
      title={t('parties.title')}
      actions={
        canWrite && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('parties.add')}
          </Button>
        )
      }
    >
      {parties.error && !parties.data ? (
        <ErrorState
          title={t('parties.errorTitle')}
          error={parties.error}
          onRetry={() => void parties.refetch()}
          headingLevel={3}
        />
      ) : null}
      {parties.isPending && <Skeleton />}
      <ul className="divide-y divide-divider">
        {ordered.map((party) => (
          <li
            key={`${party.participantId}:${party.role}`}
            className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 py-1.5"
          >
            <span className="flex flex-col">
              <span className="text-sm text-text-muted">{t(`role.${party.role}`)}</span>
              <bdi>{companyName(party)}</bdi>
            </span>
            {canWrite && ADDABLE.includes(party.role) && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('parties.removeNamed', {
                  company: companyName(party),
                  role: t(`role.${party.role}`),
                })}
                onClick={() => {
                  setRemoving(party);
                }}
              >
                {t('parties.remove')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {isAdding && (
        <AddDialog
          projectId={projectId}
          contractId={contract.id}
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          projectId={projectId}
          contract={contract}
          party={removing}
          onClose={() => {
            setRemoving(undefined);
          }}
        />
      )}
    </Card>
  );
}

function AddDialog({
  projectId,
  contractId,
  onClose,
}: {
  readonly projectId: string;
  readonly contractId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('contracts');
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const choices = usePartyChoices(user, projectId);
  const add = useAddParty(user, projectId, contractId);
  const [role, setRole] = useState<ContractRole>('engineer');
  const [participantId, setParticipantId] = useState('');
  const [isMissing, setMissing] = useState(false);
  // A company without a login can only be a contractor, and contractors are not added here.
  const companies = (choices.data ?? []).filter((choice) => choice.accessMode === 'user');

  return (
    <FormDialog
      title={t('parties.add')}
      submitLabel={t('form.addParty')}
      onClose={onClose}
      isSaving={add.isPending}
      error={add.error}
      onSubmit={() => {
        setMissing(participantId === '');
        if (participantId !== '') add.mutate({ participantId, role }, { onSuccess: onClose });
      }}
    >
      {choices.error && !choices.data ? (
        <ErrorState
          title={t('form.choicesError')}
          error={choices.error}
          onRetry={() => void choices.refetch()}
          headingLevel={3}
        />
      ) : null}
      <Select
        label={t('form.role')}
        value={role}
        options={ADDABLE.map((value) => ({ value, label: t(`role.${value}`) }))}
        onChange={(event) => {
          setRole(event.target.value as ContractRole);
        }}
      />
      <Select
        label={t('form.company')}
        required
        value={participantId}
        error={isMissing ? t('form.required') : undefined}
        placeholder={t('form.choose')}
        options={companies.map((choice) => ({
          value: choice.participantId,
          label: companyName(choice),
        }))}
        onChange={(event) => {
          setParticipantId(event.target.value);
        }}
      />
    </FormDialog>
  );
}

function RemoveDialog({
  projectId,
  contract,
  party,
  onClose,
}: {
  readonly projectId: string;
  readonly contract: Contract;
  readonly party: ContractPartyView;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('contracts');
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const remove = useRemoveParty(user, projectId, contract.id);
  // The version the person confirmed against: a change meanwhile is shown, not overwritten.
  const [ifMatch] = useState(contract.rowVersion);

  return (
    <FormDialog
      title={t('parties.removeTitle')}
      submitLabel={t('form.confirmRemove')}
      onClose={onClose}
      isSaving={remove.isPending}
      error={remove.error}
      onSubmit={() => {
        const { participantId, role } = party;
        remove.mutate({ party: { participantId, role }, ifMatch }, { onSuccess: onClose });
      }}
    >
      <p>
        {t('parties.removeBody', { company: companyName(party), role: t(`role.${party.role}`) })}
      </p>
    </FormDialog>
  );
}
