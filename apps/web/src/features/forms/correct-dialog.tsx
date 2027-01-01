import { FORM_SUBMISSION_LIMITS, type FormSubmissionDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCommands } from './queries';

/** Why the submitted form is opened again. What was submitted stays as it was. */
export function CorrectDialog({
  projectId,
  submission,
  onClose,
}: {
  readonly projectId: string;
  readonly submission: FormSubmissionDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('forms');
  const user = useSignedInUser();
  const { correct } = useCommands(user, projectId, submission.id);
  const [reason, setReason] = useState('');
  const [isMissing, setMissing] = useState(false);
  const form = useId();

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    if (reason.trim() === '') {
      setMissing(true);
      return;
    }
    correct.mutate(
      { reason: reason.trim(), rowVersion: submission.rowVersion },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('correct.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('correct.back')}
          </Button>
          <Button type="submit" form={form} isLoading={correct.isPending}>
            {t('correct.confirm')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        <TextArea
          label={t('correct.reason')}
          hint={t('correct.hint')}
          dir="auto"
          required
          maxLength={FORM_SUBMISSION_LIMITS.reason}
          value={reason}
          error={isMissing ? t('correct.missing') : undefined}
          onChange={(event) => {
            setReason(event.target.value);
            setMissing(false);
          }}
        />
        {correct.error && (
          <ErrorState title={t('correct.failed')} error={correct.error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
