import type { Company, Participation, PartyType } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from './company-name';
import { useAppointment } from './queries';

/** The parts of a company that it does not hold on the project; a removed one is free again. */
function openParts(
  company: Company,
  participations: readonly Participation[],
): readonly PartyType[] {
  const held = new Set(
    participations
      .filter((one) => one.organisationId === company.id && one.status !== 'removed')
      .map((one) => one.partyType),
  );
  return company.partyTypes.filter((type) => !held.has(type));
}

export function AppointDialog({
  projectId,
  companies,
  participations,
  onClose,
}: {
  readonly projectId: string;
  readonly companies: readonly Company[];
  readonly participations: readonly Participation[];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation(['setup', 'shell']);
  const form = useId();
  const nameOf = useCompanyName();
  const appoint = useAppointment(useSignedInUser(), projectId);
  const [companyId, setCompanyId] = useState('');
  const [chosenPart, setPart] = useState('');
  const [contract, setContract] = useState('');
  const [isAsked, setAsked] = useState(false);
  const company = companies.find((one) => one.id === companyId);
  const parts = company ? openParts(company, participations) : [];
  const holdsAll = company !== undefined && parts.length === 0;
  // A company with one part needs no choice.
  const part =
    parts.find((one) => one === chosenPart) ?? (parts.length === 1 ? parts[0] : undefined);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (!company || !part || appoint.isPending) return;
    appoint.mutate(
      {
        appoint: {
          organisationId: company.id,
          partyType: part,
          ...(contract.trim() === '' ? {} : { contractReference: contract.trim() }),
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('appoint.title')}
      onClose={onClose}
      isDismissible={!appoint.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={appoint.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={appoint.isPending}>
            {t('actions.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {appoint.error !== null && (
          <ErrorState title={t('failed')} error={appoint.error} headingLevel={3} />
        )}
        <Select
          label={t('appoint.company')}
          value={companyId}
          required
          placeholder={t('appoint.choose')}
          options={companies.map((one) => ({ value: one.id, label: nameOf(one) }))}
          error={isAsked && !company ? t('appoint.missing') : undefined}
          onChange={(event) => {
            setCompanyId(event.target.value);
            setPart('');
          }}
        />
        <Select
          label={t('appoint.part')}
          value={part ?? ''}
          required
          placeholder={t('appoint.choose')}
          options={parts.map((type) => ({ value: type, label: t(`shell:partyType.${type}`) }))}
          error={isAsked && company && !part && !holdsAll ? t('appoint.missing') : undefined}
          onChange={(event) => {
            setPart(event.target.value);
          }}
        />
        {holdsAll && <p role="alert">{t('appoint.allHeld')}</p>}
        <TextField
          label={t('appoint.contract')}
          value={contract}
          dir="auto"
          onChange={(event) => {
            setContract(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
