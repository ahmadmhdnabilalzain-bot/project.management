import { MOBILISATION_KINDS, TERM_TEXT_MAX, type MobilisationKind } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useAddToContract } from './queries';

export function AddMobilisationDialog({
  projectId,
  contractId,
  onClose,
}: {
  readonly projectId: string;
  readonly contractId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('commercial-terms');
  const add = useAddToContract(useSignedInUser(), projectId, contractId);
  const [kind, setKind] = useState<MobilisationKind | ''>('');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [isChecked, setChecked] = useState(false);
  const required = (text: string) =>
    isChecked && text.trim() === '' ? t('form.required') : undefined;

  return (
    <FormDialog
      title={t('mobilisation.add')}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={add.isPending}
      error={add.error}
      onSubmit={() => {
        setChecked(true);
        if (kind === '' || title.trim() === '' || dueOn === '') return;
        const body = { kind, title: title.trim(), dueOn };
        add.mutate({ kind: 'mobilisation', body }, { onSuccess: onClose });
      }}
    >
      <Select
        label={t('field.kind')}
        required
        placeholder={t('form.choose')}
        value={kind}
        error={required(kind)}
        options={MOBILISATION_KINDS.map((value) => ({ value, label: t(`facility.${value}`) }))}
        onChange={(event) => {
          setKind(event.target.value as MobilisationKind | '');
        }}
      />
      <TextField
        label={t('field.item')}
        required
        hint={t('form.noAmounts')}
        maxLength={TERM_TEXT_MAX}
        value={title}
        error={required(title)}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <TextField
        type="date"
        label={t('field.due')}
        required
        value={dueOn}
        error={required(dueOn)}
        onChange={(event) => {
          setDueOn(event.target.value);
        }}
      />
    </FormDialog>
  );
}
