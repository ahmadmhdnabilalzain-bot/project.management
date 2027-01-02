import type { MobilisationItem } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useMoveMobilisation } from './queries';

export function MoveMobilisationDialog({
  projectId,
  contractId,
  item,
  onClose,
}: {
  readonly projectId: string;
  readonly contractId: string;
  readonly item: MobilisationItem;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('commercial-terms');
  const move = useMoveMobilisation(useSignedInUser(), projectId, contractId);
  // The record as the form opened: a later reading must not move what the user is changing.
  const [opened] = useState(item);
  const [dueOn, setDueOn] = useState(opened.dueOn);
  const [doneOn, setDoneOn] = useState(opened.doneOn ?? '');
  const [withdrawn, setWithdrawn] = useState(opened.withdrawn);
  const [isChecked, setChecked] = useState(false);

  return (
    <FormDialog
      title={t('mobilisation.updateNamed', { title: opened.title })}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={move.isPending}
      error={move.error}
      onSubmit={() => {
        setChecked(true);
        if (dueOn === '') return;
        const body = { dueOn, doneOn: doneOn === '' ? null : doneOn, withdrawn };
        move.mutate(
          { itemId: opened.id, ifMatch: opened.rowVersion, body },
          { onSuccess: onClose },
        );
      }}
    >
      <TextField
        type="date"
        label={t('field.due')}
        required
        value={dueOn}
        error={isChecked && dueOn === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setDueOn(event.target.value);
        }}
      />
      <TextField
        type="date"
        label={t('field.doneOn')}
        hint={t('mobilisation.doneHint')}
        value={doneOn}
        onChange={(event) => {
          setDoneOn(event.target.value);
        }}
      />
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5"
          checked={withdrawn}
          onChange={(event) => {
            setWithdrawn(event.target.checked);
          }}
        />
        <span>{t('mobilisation.notNeeded')}</span>
      </label>
    </FormDialog>
  );
}
