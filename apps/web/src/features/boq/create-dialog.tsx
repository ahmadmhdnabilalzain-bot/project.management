import { BOQ_TITLE_MAX, type BoqBillDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useContractRegister } from '../contracts/contract-queries';
import { useCreateBill } from './boq-queries';
import { FormDialog } from './form-dialog';

export function CreateDialog({
  projectId,
  onClose,
  onCreated,
}: {
  readonly projectId: string;
  readonly onClose: () => void;
  readonly onCreated: (bill: BoqBillDetail) => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const can = useCan();
  const create = useCreateBill(user, projectId);
  const [title, setTitle] = useState('');
  const [contractId, setContractId] = useState('');
  const [isChecked, setChecked] = useState(false);

  const submit = () => {
    setChecked(true);
    if (title.trim() === '') return;
    create.mutate(
      { title: title.trim(), ...(contractId === '' ? {} : { contractId }) },
      {
        onSuccess: (bill) => {
          onClose();
          onCreated(bill);
        },
      },
    );
  };

  return (
    <FormDialog
      title={t('new')}
      submitLabel={t('form.create')}
      onClose={onClose}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={submit}
    >
      <TextField
        label={t('form.billTitle')}
        required
        maxLength={BOQ_TITLE_MAX}
        dir="auto"
        value={title}
        error={isChecked && title.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      {can('contract:view') && (
        <ContractSelect projectId={projectId} value={contractId} onChange={setContractId} />
      )}
    </FormDialog>
  );
}

function ContractSelect({
  projectId,
  value,
  onChange,
}: {
  readonly projectId: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const { contracts = [] } = useContractRegister(user, projectId);
  return (
    <Select
      label={t('form.contract')}
      value={value}
      placeholder={t('form.noContract')}
      options={contracts.map(({ id, reference }) => ({ value: id, label: reference }))}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
