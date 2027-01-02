import { withdrawApprovedSampleRequestSchema, type ApprovedSampleDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { CommandError, isOvertaken } from '../../submittals/command-error';
import { errorOf, type SampleError } from '../sample-form';
import { useWithdraw } from './queries';

export function WithdrawDialog({
  projectId,
  entry,
  onClose,
}: {
  readonly projectId: string;
  readonly entry: ApprovedSampleDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const withdraw = useWithdraw(user, projectId);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<SampleError>();

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = withdrawApprovedSampleRequestSchema.safeParse({ reason });
    const issue = checked.error?.issues[0];
    setError(issue ? errorOf(issue, reason) : undefined);
    if (checked.success) {
      withdraw.mutate({ entry, reason: checked.data.reason }, { onSuccess: onClose });
    }
  };

  return (
    <Dialog
      isOpen
      title={t('approved.action.withdraw')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            variant="danger"
            isLoading={withdraw.isPending}
            disabled={withdraw.error !== null && isOvertaken(withdraw.error)}
          >
            {t('approved.action.withdraw')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {withdraw.error && <CommandError error={withdraw.error} />}
        <p>{t('approved.confirmWithdraw')}</p>
        <TextArea
          label={t('approved.reason')}
          hint={t('approved.reasonHint')}
          required
          dir="auto"
          rows={4}
          maxLength={1000}
          value={reason}
          error={error && t(`sample.formError.${error}`)}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
