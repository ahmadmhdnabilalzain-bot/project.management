import type { CorrespondenceDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../submittals/command-error';
import { CheckBox } from './check-box';
import { useCorrespondenceCommand, type Command } from './queries';

/** Asks before a record moves, and takes what the move needs. */
export function CommandDialog({
  projectId,
  command,
  record,
  onClose,
}: {
  readonly projectId: string;
  readonly command: Command;
  readonly record: CorrespondenceDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const run = useCorrespondenceCommand(user, projectId);
  const form = useId();
  const [reason, setReason] = useState('');
  const [time, setTime] = useState(false);
  const [cost, setCost] = useState(false);
  const [isTried, setTried] = useState(false);
  const isMissing = command === 'void' && reason.trim() === '';

  const bodyOf = (): object => {
    if (command === 'void') return { reason: reason.trim() };
    if (command === 'stateEffect') return { timeEffect: time, costEffect: cost };
    return {};
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (isMissing) return;
    run.mutate({ command, record, body: bodyOf() }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t(`correspondence.dialog.${command}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            variant={command === 'void' ? 'danger' : 'primary'}
            isLoading={run.isPending}
            disabled={run.error !== null && isOvertaken(run.error)}
          >
            {t(`correspondence.confirmButton.${command}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {run.error && <CommandError error={run.error} />}
        <p>{t(`correspondence.confirm.${command}`)}</p>
        {command === 'void' && (
          <TextArea
            label={t('correspondence.field.reason')}
            required
            hint={t('correspondence.noMoney')}
            rows={4}
            maxLength={500}
            value={reason}
            error={isTried && isMissing ? t('correspondence.formError.required') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        )}
        {command === 'stateEffect' && (
          <>
            <CheckBox label={t('correspondence.timeEffect')} checked={time} onChange={setTime} />
            <CheckBox label={t('correspondence.costEffect')} checked={cost} onChange={setCost} />
          </>
        )}
      </form>
    </Dialog>
  );
}
