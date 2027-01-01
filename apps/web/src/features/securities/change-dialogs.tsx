import { SECURITY_END_STATUSES, type SecurityEndStatus } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useChangeSecurity } from './queries';
import type { Family, Security } from './securities';

interface ChangeProps {
  readonly family: Family;
  readonly projectId: string;
  readonly item: Security;
  readonly onClose: () => void;
}

/** What both changes share: the version the form started from, and a reason every party reads. */
function useChange({ family, projectId, item }: ChangeProps) {
  const change = useChangeSecurity(useSignedInUser(), projectId, family, item.id);
  // A change made meanwhile is not overwritten.
  const [ifMatch] = useState(item.rowVersion);
  const [reason, setReason] = useState('');
  const [isChecked, setChecked] = useState(false);
  return { change, ifMatch, reason, setReason, isChecked, setChecked };
}

export function ExtendDialog(props: ChangeProps) {
  const { t } = useTranslation('securities');
  const { change, ifMatch, reason, setReason, isChecked, setChecked } = useChange(props);
  const [expiresOn, setExpiresOn] = useState('');
  const isLater = expiresOn > props.item.expiresOn;

  return (
    <FormDialog
      title={t('detail.extend')}
      submitLabel={t('form.save')}
      onClose={props.onClose}
      isSaving={change.isPending}
      error={change.error}
      onSubmit={() => {
        setChecked(true);
        if (!isLater || reason.trim() === '') return;
        change.mutate(
          { change: { expiresOn, reason: reason.trim() }, ifMatch },
          { onSuccess: props.onClose },
        );
      }}
    >
      <TextField
        label={t('field.newExpiry')}
        type="date"
        required
        value={expiresOn}
        error={isChecked && !isLater ? t('form.mustBeLater') : undefined}
        onChange={(event) => {
          setExpiresOn(event.target.value);
        }}
      />
      <TextField
        label={t('field.reason')}
        hint={t('form.noAmounts')}
        required
        maxLength={200}
        value={reason}
        error={isChecked && reason.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}

export function EndDialog(props: ChangeProps) {
  const { t } = useTranslation('securities');
  const { change, ifMatch, reason, setReason, isChecked, setChecked } = useChange(props);
  const [status, setStatus] = useState<SecurityEndStatus | ''>('');
  const problem = (value: string) =>
    isChecked && value.trim() === '' ? t('form.required') : undefined;

  return (
    <FormDialog
      title={t('detail.end')}
      submitLabel={t('detail.end')}
      onClose={props.onClose}
      isSaving={change.isPending}
      error={change.error}
      onSubmit={() => {
        setChecked(true);
        if (status === '' || reason.trim() === '') return;
        change.mutate(
          { change: { status, reason: reason.trim() }, ifMatch },
          { onSuccess: props.onClose },
        );
      }}
    >
      <p className="text-text-muted">{t('form.endIsFinal')}</p>
      <Select
        label={t('field.ending')}
        required
        placeholder={t('form.choose')}
        value={status}
        error={problem(status)}
        options={SECURITY_END_STATUSES.map((value) => ({ value, label: t(`status.${value}`) }))}
        onChange={(event) => {
          setStatus(event.target.value as SecurityEndStatus);
        }}
      />
      <TextField
        label={t('field.reason')}
        hint={t('form.noAmounts')}
        required
        maxLength={200}
        value={reason}
        error={problem(reason)}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
