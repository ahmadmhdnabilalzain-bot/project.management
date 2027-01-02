import {
  changePaymentClaimDueSchema,
  paymentClaimActionSchema,
  type PaymentClaimAction,
  type PaymentClaimDetail,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextArea, TextField, type ButtonVariant } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { CLAIM_PERMISSIONS } from './permissions';
import { useChangeDue, useClaimStep } from './queries';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [PaymentClaimAction, ButtonVariant])[] = [
  ['submit', 'primary'],
  ['accept', 'primary'],
  ['certify', 'primary'],
  ['approve', 'primary'],
  ['answer', 'primary'],
  ['revise', 'primary'],
  ['record_payment', 'primary'],
  ['query', 'secondary'],
  ['return', 'secondary'],
  ['correct', 'secondary'],
];

/** The day each of these needs, and the words the note is asked for with. */
const NEEDS_DAY: Partial<Record<PaymentClaimAction, 'dueOn' | 'paidOn'>> = {
  submit: 'dueOn',
  record_payment: 'paidOn',
};
const NEEDS_NOTE: readonly PaymentClaimAction[] = ['return', 'query', 'correct'];

type Asking = { readonly claim: PaymentClaimDetail } & (
  { readonly action: PaymentClaimAction } | { readonly action: 'change_due' }
);

/**
 * What the server says the caller may do now. The due date is the contractor's to move, until the
 * claim is paid; the server refuses everyone else.
 */
export function ClaimActions({
  projectId,
  claim,
}: {
  readonly projectId: string;
  readonly claim: PaymentClaimDetail;
}) {
  const { t } = useTranslation('payment-claims');
  const can = useCan();
  // The claim as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<Asking>();
  const close = () => {
    setAsking(undefined);
  };
  const mayMoveDue =
    can(CLAIM_PERMISSIONS.submit) && claim.dueOn !== null && claim.stage !== 'paid';
  return (
    <>
      {BUTTONS.filter(([action]) => claim.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            setAsking({ action, claim });
          }}
        >
          {t(`action.${action}`)}
        </Button>
      ))}
      {mayMoveDue && (
        <Button
          variant="secondary"
          onClick={() => {
            setAsking({ action: 'change_due', claim });
          }}
        >
          {t('action.change_due')}
        </Button>
      )}
      {asking?.action === 'change_due' && (
        <DueDialog projectId={projectId} claim={asking.claim} onClose={close} />
      )}
      {asking && asking.action !== 'change_due' && (
        <StepDialog
          projectId={projectId}
          claim={asking.claim}
          action={asking.action}
          onClose={close}
        />
      )}
    </>
  );
}

function StepDialog({
  projectId,
  claim,
  action,
  onClose,
}: {
  readonly projectId: string;
  readonly claim: PaymentClaimDetail;
  readonly action: PaymentClaimAction;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('payment-claims');
  const user = useSignedInUser();
  const step = useClaimStep(user, projectId, claim.id);
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');
  const [errors, setErrors] = useState<{ note?: string; day?: string }>({});
  const dayField = NEEDS_DAY[action];
  const needsNote = NEEDS_NOTE.includes(action);

  const submit = () => {
    const read = paymentClaimActionSchema.safeParse({
      action,
      ...(note.trim() === '' ? {} : { note }),
      ...(dayField && day !== '' ? { [dayField]: day } : {}),
    });
    const next = {
      ...(needsNote && note.trim() === '' ? { note: t('form.noteRequired') } : {}),
      ...(dayField && day === '' ? { day: t('form.dayRequired') } : {}),
      ...(read.success || !read.error.issues.some((issue) => issue.path[0] === 'note')
        ? {}
        : { note: t('form.noteRefused') }),
    };
    setErrors(next);
    if (!read.success || Object.keys(next).length > 0) return;
    step.mutate({ body: read.data, ifMatch: claim.rowVersion }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t(`action.${action}`)}
      submitLabel={t(`action.${action}`)}
      onClose={onClose}
      onSubmit={submit}
      isSaving={step.isPending}
      error={step.error}
    >
      <p>{t(`explain.${action}`)}</p>
      {dayField && (
        <TextField
          type="date"
          label={t(`form.${dayField}`)}
          value={day}
          error={errors.day}
          onChange={(event) => {
            setDay(event.target.value);
          }}
        />
      )}
      <TextArea
        label={t(needsNote ? 'form.reason' : 'form.note')}
        value={note}
        error={errors.note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}

function DueDialog({
  projectId,
  claim,
  onClose,
}: {
  readonly projectId: string;
  readonly claim: PaymentClaimDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('payment-claims');
  const user = useSignedInUser();
  const change = useChangeDue(user, projectId, claim.id);
  const [dueOn, setDueOn] = useState(claim.dueOn ?? '');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ note?: string; day?: string }>({});

  const submit = () => {
    const read = changePaymentClaimDueSchema.safeParse({ dueOn, note });
    const fields = read.success ? [] : read.error.issues.map((issue) => issue.path[0]);
    setErrors({
      ...(fields.includes('dueOn') ? { day: t('form.dayRequired') } : {}),
      ...(fields.includes('note')
        ? { note: t(note.trim() === '' ? 'form.noteRequired' : 'form.noteRefused') }
        : {}),
    });
    if (!read.success) return;
    change.mutate({ body: read.data, ifMatch: claim.rowVersion }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t('action.change_due')}
      submitLabel={t('form.save')}
      onClose={onClose}
      onSubmit={submit}
      isSaving={change.isPending}
      error={change.error}
    >
      <TextField
        type="date"
        label={t('form.dueOn')}
        value={dueOn}
        error={errors.day}
        onChange={(event) => {
          setDueOn(event.target.value);
        }}
      />
      <TextArea
        label={t('form.reason')}
        value={note}
        error={errors.note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}
