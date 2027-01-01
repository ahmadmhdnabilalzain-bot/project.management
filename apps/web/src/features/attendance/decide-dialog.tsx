import { PROBLEM_CODES, REJECTION_REASONS, type AttendanceEvent } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState, Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCosign } from './queries';

export type Decision = 'confirmed' | 'rejected';

/** What the server's refusal means for this page; anything else keeps the problem's own words. */
const REFUSALS: Readonly<Record<string, 'ownEntry' | 'decided'>> = {
  [PROBLEM_CODES.forbidden]: 'ownEntry',
  [PROBLEM_CODES.conflict]: 'decided',
};

/** A decision cannot be taken back, so it is asked for once more, with the entry in front. */
export function DecideDialog({
  projectId,
  entry,
  decision,
  summary,
  onClose,
}: {
  readonly projectId: string;
  readonly entry: AttendanceEvent;
  readonly decision: Decision;
  readonly summary: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('attendance');
  const user = useSignedInUser();
  const command = useCosign(user, projectId);
  const form = useId();
  const [reason, setReason] = useState('');
  const [isTried, setTried] = useState(false);
  const refusal =
    command.error instanceof ApiError ? REFUSALS[command.error.code] : undefined;

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const chosen = REJECTION_REASONS.find((one) => one === reason);
    if (decision === 'rejected' && !chosen) return;
    command.mutate(
      {
        eventId: entry.id,
        body: chosen ? { decision: 'rejected', reason: chosen } : { decision: 'confirmed' },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(`review.${decision}.title`)}
      description={summary}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('review.close')}
          </Button>
          <Button
            type="submit"
            form={form}
            isLoading={command.isPending}
            disabled={refusal !== undefined}
          >
            {t(`review.${decision}.send`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        {decision === 'rejected' && (
          <Select
            label={t('review.reason')}
            required
            placeholder={t('review.choose')}
            value={reason}
            error={isTried && reason === '' ? t('review.reasonNeeded') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            options={REJECTION_REASONS.map((one) => ({
              value: one,
              label: t(`review.rejection.${one}`),
            }))}
          />
        )}
        {refusal && (
          <p role="alert" className="text-sm text-critical">
            {t(`review.${refusal}`)}
          </p>
        )}
        {command.error && !refusal && (
          <ErrorState title={t('review.failed')} error={command.error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
