import {
  SUBCONTRACT_PRICING,
  SUBCONTRACT_TEXT_MAX,
  subcontractTermsSchema,
  type SubcontractTermsVersion,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useAddTerms } from './queries';

const daysOf = (text: string) => (text.trim() === '' ? undefined : Number(text));

/** A new version of the terms, started from the one in force. */
export function TermsDialog({
  projectId,
  contractId,
  current,
  onClose,
}: {
  readonly projectId: string;
  readonly contractId: string;
  readonly current: SubcontractTermsVersion | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('subcontracts');
  const save = useAddTerms(useSignedInUser(), projectId, contractId);
  const [pricing, setPricing] = useState<string>(current?.pricing ?? '');
  const [scope, setScope] = useState(current?.scope ?? '');
  const [payWhenPaid, setPayWhenPaid] = useState(current?.payWhenPaid ? 'yes' : 'no');
  const [longStop, setLongStop] = useState(String(current?.longStopDays ?? ''));
  const [response, setResponse] = useState(String(current?.backChargeResponseDays ?? ''));
  const [isChecked, setChecked] = useState(false);

  const body = {
    pricing,
    scope,
    payWhenPaid: payWhenPaid === 'yes',
    ...(payWhenPaid === 'yes' ? { longStopDays: daysOf(longStop) } : {}),
    ...(response.trim() === '' ? {} : { backChargeResponseDays: daysOf(response) }),
  };
  const parsed = subcontractTermsSchema.safeParse(body);
  const wrong = (field: string) =>
    isChecked && !parsed.success && parsed.error.issues.some((issue) => issue.path[0] === field);

  return (
    <FormDialog
      title={t(current ? 'terms.change' : 'terms.record')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => {
        setChecked(true);
        if (parsed.success) save.mutate(parsed.data, { onSuccess: onClose });
      }}
    >
      <Select
        label={t('field.pricing')}
        required
        placeholder={t('form.choose')}
        error={wrong('pricing') ? t('form.required') : undefined}
        options={SUBCONTRACT_PRICING.map((value) => ({ value, label: t(`pricing.${value}`) }))}
        value={pricing}
        onChange={(event) => {
          setPricing(event.target.value);
        }}
      />
      <TextArea
        label={t('field.scope')}
        required
        dir="auto"
        maxLength={SUBCONTRACT_TEXT_MAX}
        error={wrong('scope') ? t('form.required') : undefined}
        value={scope}
        onChange={(event) => {
          setScope(event.target.value);
        }}
      />
      <Select
        label={t('field.payWhenPaid')}
        required
        options={[
          { value: 'no', label: t('no') },
          { value: 'yes', label: t('yes') },
        ]}
        value={payWhenPaid}
        onChange={(event) => {
          setPayWhenPaid(event.target.value);
        }}
      />
      {payWhenPaid === 'yes' && (
        <TextField
          label={t('field.longStopDays')}
          required
          inputMode="numeric"
          dir="ltr"
          error={wrong('longStopDays') ? t('form.badDays') : undefined}
          value={longStop}
          onChange={(event) => {
            setLongStop(event.target.value);
          }}
        />
      )}
      <TextField
        label={t('field.responseDays')}
        hint={t('terms.windowHint')}
        inputMode="numeric"
        dir="ltr"
        error={wrong('backChargeResponseDays') ? t('form.badDays') : undefined}
        value={response}
        onChange={(event) => {
          setResponse(event.target.value);
        }}
      />
    </FormDialog>
  );
}
