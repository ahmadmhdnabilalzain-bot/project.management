import {
  BOND_KINDS,
  INSURANCE_CLASSES,
  SECURITY_NAME_MAX,
  type BondKind,
  type BondList,
  type CreateBond,
  type CreatePolicy,
  type InsuranceClass,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useCreateSecurity } from './queries';
import type { Family } from './securities';

const EMPTY = {
  contractId: '',
  type: '',
  by: '',
  insuredParties: '',
  from: '',
  expiresOn: '',
  requiredUntil: '',
};
type Draft = typeof EMPTY;
type Field = keyof Draft;

/** What the chosen family cannot be recorded without. */
const required = (family: Family): readonly Field[] => [
  'contractId',
  'type',
  'by',
  ...(family === 'insurance' ? (['insuredParties'] as const) : []),
  'from',
  'expiresOn',
];

function toBody(family: Family, draft: Draft): CreateBond | CreatePolicy {
  const shared = { contractId: draft.contractId, expiresOn: draft.expiresOn };
  if (family === 'bonds') {
    return {
      ...shared,
      kind: draft.type as BondKind,
      issuerName: draft.by.trim(),
      issuedOn: draft.from,
      ...(draft.requiredUntil ? { requiredUntil: draft.requiredUntil } : {}),
    };
  }
  return {
    ...shared,
    class: draft.type as InsuranceClass,
    insurerName: draft.by.trim(),
    insuredParties: draft.insuredParties.trim(),
    startsOn: draft.from,
  };
}

export function CreateDialog({
  family,
  projectId,
  contracts,
  onClose,
  onCreated,
}: {
  readonly family: Family;
  readonly projectId: string;
  readonly contracts: BondList['contractChoices'];
  readonly onClose: () => void;
  readonly onCreated: (id: string) => void;
}) {
  const { t } = useTranslation('securities');
  const create = useCreateSecurity(useSignedInUser(), projectId, family);
  const [draft, setDraft] = useState<Draft>(() => ({
    ...EMPTY,
    contractId: contracts.length === 1 ? (contracts[0]?.id ?? '') : '',
  }));
  const [isChecked, setChecked] = useState(false);
  const isEarly = draft.expiresOn !== '' && draft.from !== '' && draft.expiresOn < draft.from;
  const problem = (field: Field) =>
    isChecked && draft[field].trim() === '' ? t('form.required') : undefined;
  const bind = (field: Field) => ({
    value: draft[field],
    onChange: (event: { target: { value: string } }) => {
      setDraft({ ...draft, [field]: event.target.value });
    },
  });
  const types =
    family === 'bonds'
      ? BOND_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))
      : INSURANCE_CLASSES.map((value) => ({ value, label: t(`class.${value}`) }));

  const submit = () => {
    setChecked(true);
    if (isEarly || required(family).some((field) => draft[field].trim() === '')) return;
    create.mutate(toBody(family, draft), {
      onSuccess: (made) => {
        onClose();
        onCreated(made.id);
      },
    });
  };

  return (
    <FormDialog
      title={t(`${family}.new`)}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={submit}
    >
      <p className="text-text-muted">{t('form.seenByParties')}</p>
      <Select
        label={t('field.contract')}
        required
        placeholder={t('form.choose')}
        error={problem('contractId')}
        options={contracts.map((contract) => ({
          value: contract.id,
          label: contract.title ? `${contract.reference}, ${contract.title}` : contract.reference,
        }))}
        {...bind('contractId')}
      />
      <Select
        label={t(`${family}.type`)}
        required
        placeholder={t('form.choose')}
        error={problem('type')}
        options={types}
        {...bind('type')}
      />
      <TextField
        label={t(`${family}.by`)}
        hint={t('form.noAmounts')}
        required
        maxLength={SECURITY_NAME_MAX}
        error={problem('by')}
        {...bind('by')}
      />
      {family === 'insurance' && (
        <TextField
          label={t('field.insuredParties')}
          required
          maxLength={SECURITY_NAME_MAX}
          error={problem('insuredParties')}
          {...bind('insuredParties')}
        />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={t(family === 'bonds' ? 'field.issuedOn' : 'field.startsOn')}
          type="date"
          required
          error={problem('from')}
          {...bind('from')}
        />
        <TextField
          label={t('field.expiresOn')}
          type="date"
          required
          error={isChecked && isEarly ? t('form.endsBeforeStart') : problem('expiresOn')}
          {...bind('expiresOn')}
        />
      </div>
      {family === 'bonds' && (
        <TextField
          label={t('field.requiredUntil')}
          hint={t('form.requiredUntilHint')}
          type="date"
          {...bind('requiredUntil')}
        />
      )}
    </FormDialog>
  );
}
