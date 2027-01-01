import type { Stamp } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { useStampCandidates, useStampChange } from './queries';

/** Chooses a member of the company who may apply the stamp, never oneself. */
export function SignatoryDialog({
  stamp,
  onClose,
}: {
  readonly stamp: Stamp;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation(['stamps', 'setup']);
  const form = useId();
  const user = useSignedInUser();
  const candidates = useStampCandidates(user);
  const change = useStampChange(user, stamp);
  const [userId, setUserId] = useState('');
  const [roleLabel, setRoleLabel] = useState('');
  const [isAsked, setAsked] = useState(false);
  const taken = new Set([user.userId, ...stamp.signatories.map((s) => s.userId)]);
  const open = (candidates.data ?? []).filter((person) => !taken.has(person.userId));

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (userId === '' || roleLabel.trim() === '' || change.isPending) return;
    change.mutate(
      { kind: 'authorise', userId, roleLabel: roleLabel.trim() },
      { onSuccess: onClose },
    );
  };
  const error = change.error ?? candidates.error;

  return (
    <Dialog
      isOpen
      title={t('signatory.title')}
      description={t('signatory.body')}
      onClose={onClose}
      isDismissible={!change.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={change.isPending}>
            {t('setup:actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={change.isPending}>
            {t('setup:actions.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {error !== null && <ErrorState title={t('setup:failed')} error={error} headingLevel={3} />}
        {candidates.data !== undefined && open.length === 0 && (
          <p className="text-sm">{t('signatory.nobody')}</p>
        )}
        <Select
          label={t('signatory.person')}
          value={userId}
          required
          placeholder={t('signatory.choose')}
          options={open.map((person) => ({ value: person.userId, label: person.name }))}
          error={isAsked && userId === '' ? t('form.required') : undefined}
          onChange={(event) => {
            setUserId(event.target.value);
          }}
        />
        <TextField
          label={t('signatory.role')}
          hint={t('signatory.roleHint')}
          value={roleLabel}
          required
          maxLength={80}
          error={isAsked && roleLabel.trim() === '' ? t('form.required') : undefined}
          onChange={(event) => {
            setRoleLabel(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
