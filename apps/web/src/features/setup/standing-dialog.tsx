import { type Participation, STATUS_REASON_MAX } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useParticipantName } from './company-name';
import { type StandingStep, useStanding } from './queries';

/** Suspending a company or taking it back: what will happen, and the reason it will read. */
export function StandingDialog({
  projectId,
  step,
  participation,
  onClose,
}: {
  readonly projectId: string;
  readonly step: StandingStep;
  readonly participation: Participation;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const form = useId();
  const nameOf = useParticipantName();
  const standing = useStanding(useSignedInUser(), projectId);
  const [reason, setReason] = useState('');
  const [isAsked, setAsked] = useState(false);
  const said = reason.trim();

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (said === '' || standing.isPending) return;
    standing.mutate(
      { step, participantId: participation.participantId, reason: said },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(`standing.${step}.title`, { company: nameOf(participation) })}
      description={t(`standing.${step}.body`)}
      onClose={onClose}
      isDismissible={!standing.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={standing.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            variant={step === 'suspend' ? 'danger' : 'primary'}
            isLoading={standing.isPending}
          >
            {t(`standing.${step}.verb`)}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {standing.error !== null && (
          <ErrorState title={t('failed')} error={standing.error} headingLevel={3} />
        )}
        <TextArea
          label={t('standing.reason')}
          value={reason}
          required
          maxLength={STATUS_REASON_MAX}
          data-autofocus
          error={isAsked && said === '' ? t('standing.missing') : undefined}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
