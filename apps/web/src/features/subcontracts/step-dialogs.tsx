/** Notice, answer and withdrawal of a back-charge. */
import {
  BACK_CHARGE_ANSWERS,
  SUBCONTRACT_TEXT_MAX,
  type BackChargeAnswer,
  type BackChargeDetail,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { amountText, parseAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { useChangeBackCharge } from './queries';

export interface StepProps {
  readonly projectId: string;
  readonly item: BackChargeDetail;
  readonly onClose: () => void;
}

/** What every step shares: the version the form started from, so a change made since is kept. */
function useStep({ projectId, item }: StepProps) {
  const step = useChangeBackCharge(useSignedInUser(), projectId, item.id);
  const [ifMatch] = useState(item.rowVersion);
  const [isChecked, setChecked] = useState(false);
  return { step, ifMatch, isChecked, setChecked };
}

export function NotifyDialog(props: StepProps) {
  const { t } = useTranslation('subcontracts');
  const { step, ifMatch, isChecked, setChecked } = useStep(props);
  const [notifiedOn, setNotifiedOn] = useState('');
  return (
    <FormDialog
      title={t('charge.notify')}
      submitLabel={t('form.save')}
      onClose={props.onClose}
      isSaving={step.isPending}
      error={step.error}
      onSubmit={() => {
        setChecked(true);
        if (notifiedOn === '') return;
        step.mutate(
          { change: { kind: 'notify', body: { notifiedOn } }, ifMatch },
          { onSuccess: props.onClose },
        );
      }}
    >
      <p className="text-text-muted">{t('charge.notifyFixes')}</p>
      <TextField
        type="date"
        label={t('field.notifiedOn')}
        required
        error={isChecked && notifiedOn === '' ? t('form.required') : undefined}
        value={notifiedOn}
        onChange={(event) => {
          setNotifiedOn(event.target.value);
        }}
      />
    </FormDialog>
  );
}

export function AnswerDialog(props: StepProps) {
  const { t } = useTranslation('subcontracts');
  const { step, ifMatch, isChecked, setChecked } = useStep(props);
  const { amountMinor, currency } = props.item;
  const [status, setStatus] = useState<BackChargeAnswer | ''>('');
  const [answeredOn, setAnsweredOn] = useState('');
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState<string>(amountText(amountMinor, currency));
  const agreed = parseAmount(amount, currency);
  const isAgreedWrong = status === 'agreed' && (agreed === null || agreed <= 0);

  return (
    <FormDialog
      title={t('charge.answer')}
      submitLabel={t('form.save')}
      onClose={props.onClose}
      isSaving={step.isPending}
      error={step.error}
      onSubmit={() => {
        setChecked(true);
        if (status === '' || answeredOn === '' || note.trim() === '' || isAgreedWrong) return;
        const body = {
          status,
          answeredOn,
          note: note.trim(),
          ...(status === 'agreed' && agreed !== null ? { agreedAmountMinor: agreed } : {}),
        };
        step.mutate({ change: { kind: 'answer', body }, ifMatch }, { onSuccess: props.onClose });
      }}
    >
      <Select
        label={t('field.answer')}
        required
        placeholder={t('form.choose')}
        error={isChecked && status === '' ? t('form.required') : undefined}
        options={BACK_CHARGE_ANSWERS.map((value) => ({ value, label: t(`status.${value}`) }))}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value as BackChargeAnswer | '');
        }}
      />
      <TextField
        type="date"
        label={t('field.answeredOn')}
        required
        error={isChecked && answeredOn === '' ? t('form.required') : undefined}
        value={answeredOn}
        onChange={(event) => {
          setAnsweredOn(event.target.value);
        }}
      />
      <TextArea
        label={t('field.answerNote')}
        required
        dir="auto"
        maxLength={SUBCONTRACT_TEXT_MAX}
        error={isChecked && note.trim() === '' ? t('form.required') : undefined}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
      {status === 'agreed' && (
        <TextField
          label={t('field.agreedIn', { currency })}
          required
          inputMode="decimal"
          dir="ltr"
          error={isChecked && isAgreedWrong ? t('form.badAmount') : undefined}
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
          }}
        />
      )}
    </FormDialog>
  );
}

export function WithdrawDialog(props: StepProps) {
  const { t } = useTranslation('subcontracts');
  const { step, ifMatch, isChecked, setChecked } = useStep(props);
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      title={t('charge.withdraw')}
      submitLabel={t('charge.withdraw')}
      onClose={props.onClose}
      isSaving={step.isPending}
      error={step.error}
      onSubmit={() => {
        setChecked(true);
        if (reason.trim() === '') return;
        step.mutate(
          { change: { kind: 'withdraw', body: { reason: reason.trim() } }, ifMatch },
          { onSuccess: props.onClose },
        );
      }}
    >
      <TextArea
        label={t('field.reason')}
        required
        dir="auto"
        maxLength={SUBCONTRACT_TEXT_MAX}
        error={isChecked && reason.trim() === '' ? t('form.required') : undefined}
        value={reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </FormDialog>
  );
}
