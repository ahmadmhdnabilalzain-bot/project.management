import { type BoqBillDetail, type BoqOutcome, DECISION_COMMENT_MAX_LENGTH } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useBillStep, useDecideBill } from './review-queries';

interface Props {
  readonly projectId: string;
  readonly bill: BoqBillDetail;
}

/** Send for review, start the next revision, or decide: whatever is open to this person now. */
export function ReviewActions({ projectId, bill }: Props) {
  const { t } = useTranslation('boq');
  const [open, setOpen] = useState<'submit' | 'revise' | 'decide'>();
  const close = () => {
    setOpen(undefined);
  };
  return (
    <>
      {bill.actions.includes('submit') && (
        <Button
          onClick={() => {
            setOpen('submit');
          }}
        >
          {t('review.send')}
        </Button>
      )}
      {bill.actions.includes('revise') && (
        <Button
          onClick={() => {
            setOpen('revise');
          }}
        >
          {t('review.revise')}
        </Button>
      )}
      {bill.openStep && (
        <Button
          onClick={() => {
            setOpen('decide');
          }}
        >
          {t('review.decide')}
        </Button>
      )}
      {(open === 'submit' || open === 'revise') && (
        <StepDialog projectId={projectId} bill={bill} step={open} onClose={close} />
      )}
      {open === 'decide' && bill.openStep && (
        <DecideDialog projectId={projectId} step={bill.openStep} onClose={close} />
      )}
    </>
  );
}

function StepDialog({
  projectId,
  bill,
  step,
  onClose,
}: Props & { readonly step: 'submit' | 'revise'; readonly onClose: () => void }) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const move = useBillStep(user, projectId, bill.id);
  const words =
    step === 'submit'
      ? { title: t('review.send'), help: t('review.sendHelp'), label: t('review.send') }
      : { title: t('review.revise'), help: t('review.reviseHelp'), label: t('review.revise') };
  return (
    <FormDialog
      title={words.title}
      submitLabel={words.label}
      onClose={onClose}
      isSaving={move.isPending}
      error={move.error}
      onSubmit={() => {
        move.mutate({ step, revisionNo: bill.revisionNo }, { onSuccess: onClose });
      }}
    >
      <p className="text-sm">{words.help}</p>
    </FormDialog>
  );
}

function DecideDialog({
  projectId,
  step,
  onClose,
}: {
  readonly projectId: string;
  readonly step: NonNullable<BoqBillDetail['openStep']>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const decide = useDecideBill(user, projectId);
  const [outcome, setOutcome] = useState<BoqOutcome>();
  const [reason, setReason] = useState('');
  const [isTried, setTried] = useState(false);
  // Every outcome but a plain approval says why.
  const needsReason = outcome !== undefined && outcome !== 'approved';
  const isMissing = needsReason && reason.trim() === '';

  return (
    <FormDialog
      title={t('review.decide')}
      submitLabel={t('review.record')}
      onClose={onClose}
      isSaving={decide.isPending}
      error={decide.error}
      onSubmit={() => {
        setTried(true);
        if (outcome === undefined || isMissing) return;
        const comment = reason.trim();
        decide.mutate(
          { step, body: { outcome, ...(comment === '' ? {} : { comment }) } },
          { onSuccess: onClose },
        );
      }}
    >
      <Select
        label={t('review.outcome')}
        required
        placeholder={t('review.choose')}
        value={outcome ?? ''}
        error={isTried && outcome === undefined ? t('form.required') : undefined}
        options={step.outcomes.map((value) => ({ value, label: t(`review.outcomes.${value}`) }))}
        onChange={(event) => {
          setOutcome(step.outcomes.find((value) => value === event.target.value));
        }}
      />
      <TextArea
        label={t('review.reason')}
        required={needsReason}
        maxLength={DECISION_COMMENT_MAX_LENGTH}
        value={reason}
        error={isTried && isMissing ? t('form.required') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
