import { CONTRACT_EVENT_KINDS, TERM_TEXT_MAX, type ContractEventKind } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useAddToContract } from './queries';

export function AddEventDialog({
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
  const [kind, setKind] = useState<ContractEventKind | ''>('');
  const [on, setOn] = useState('');
  const [note, setNote] = useState('');
  const [isChecked, setChecked] = useState(false);
  const required = (text: string) => (isChecked && text === '' ? t('form.required') : undefined);

  return (
    <FormDialog
      title={t('events.add')}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={add.isPending}
      error={add.error}
      onSubmit={() => {
        setChecked(true);
        if (kind === '' || on === '') return;
        const written = note.trim() === '' ? {} : { note: note.trim() };
        add.mutate({ kind: 'event', body: { kind, on, ...written } }, { onSuccess: onClose });
      }}
    >
      <Select
        label={t('field.event')}
        required
        placeholder={t('form.choose')}
        value={kind}
        error={required(kind)}
        options={CONTRACT_EVENT_KINDS.map((value) => ({ value, label: t(`event.${value}`) }))}
        onChange={(event) => {
          setKind(event.target.value as ContractEventKind | '');
        }}
      />
      <TextField
        type="date"
        label={t('field.date')}
        required
        value={on}
        error={required(on)}
        onChange={(event) => {
          setOn(event.target.value);
        }}
      />
      <TextField
        label={t('field.note')}
        hint={t('form.noAmounts')}
        maxLength={TERM_TEXT_MAX}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}
