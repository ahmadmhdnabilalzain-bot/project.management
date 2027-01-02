import type { PersonRecordResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { dubaiToday } from '../blockers/names';
import { FormDialog } from './form-dialog';
import type { useOffboardPerson } from './queries';

/** Records that a person left. It cannot be undone, and says so before it is confirmed. */
export function OffboardDialog({
  record,
  offboard,
  onClose,
}: {
  readonly record: PersonRecordResponse;
  readonly offboard: ReturnType<typeof useOffboardPerson>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const [lastDay, setLastDay] = useState('');
  const [isMissing, setMissing] = useState(false);
  return (
    <FormDialog
      title={t('person.offboardTitle', { name: record.fullName })}
      description={t('person.offboardWarning')}
      submitLabel={t('person.offboardConfirm')}
      isSaving={offboard.isPending}
      error={offboard.error}
      onClose={onClose}
      onSubmit={() => {
        if (lastDay === '') {
          setMissing(true);
          return;
        }
        offboard.mutate(
          { body: { endOfServiceAt: lastDay }, rowVersion: record.rowVersion },
          { onSuccess: onClose },
        );
      }}
    >
      <TextField
        label={t('person.lastDay')}
        type="date"
        required
        max={dubaiToday()}
        value={lastDay}
        error={isMissing && lastDay === '' ? t('required') : undefined}
        onChange={(event) => {
          setLastDay(event.target.value);
        }}
      />
    </FormDialog>
  );
}
