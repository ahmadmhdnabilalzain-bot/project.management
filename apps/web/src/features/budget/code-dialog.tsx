import { BUDGET_NAME_MAX, COST_CODE_PATTERN, type CostCode } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { amountText, formatAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { readAmount } from './money';
import { useCreateCostCode, useUpdateCostCode } from './queries';

interface Draft {
  readonly code: string;
  readonly name: string;
  readonly budget: string;
  readonly forecast: string;
}

const draftOf = (code: CostCode | undefined, currency: string): Draft => ({
  code: code?.code ?? '',
  name: code?.name ?? '',
  budget: code ? amountText(code.budgetMinor, currency) : '',
  forecast:
    code?.forecastMinor === null || code === undefined
      ? ''
      : amountText(code.forecastMinor, currency),
});

/** What to send, or `undefined` while a field is missing or wrong. */
export function readDraft(draft: Draft, currency: string) {
  const code = draft.code.trim().toUpperCase();
  const name = draft.name.trim();
  const budgetMinor = readAmount(draft.budget, currency);
  const forecastMinor =
    draft.forecast.trim() === '' ? undefined : readAmount(draft.forecast, currency);
  if (!COST_CODE_PATTERN.test(code) || name === '') return;
  if (budgetMinor === null || forecastMinor === null) return;
  return {
    code,
    name,
    budgetMinor,
    ...(forecastMinor === undefined ? {} : { forecastMinor }),
  };
}

export function CodeDialog({
  projectId,
  currency,
  code,
  onClose,
}: {
  readonly projectId: string;
  readonly currency: string;
  /** The code to change; absent for a new one. */
  readonly code?: CostCode | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('budget');
  const { locale } = useFormatters();
  const scope = useSignedInUser();
  const create = useCreateCostCode(scope, projectId);
  const update = useUpdateCostCode(scope, projectId, code?.id ?? '');
  // The version this form started from: a change made meanwhile is not overwritten.
  const [base] = useState(code);
  const [draft, setDraft] = useState(() => draftOf(base, currency));
  const [isChecked, setChecked] = useState(false);
  const saving = base ? update : create;

  const submit = () => {
    setChecked(true);
    const body = readDraft(draft, currency);
    if (!body) return;
    if (base) update.mutate({ body, ifMatch: base.rowVersion }, { onSuccess: onClose });
    else create.mutate({ ...body, currency }, { onSuccess: onClose });
  };
  const amountField = (field: 'budget' | 'forecast', isRequired: boolean) => {
    const text = draft[field].trim();
    const minor = readAmount(text, currency);
    const isWrong = minor === null && (text !== '' || isRequired);
    return (
      <TextField
        label={t(`field.${field}In`, { currency })}
        required={isRequired}
        inputMode="decimal"
        dir="ltr"
        value={draft[field]}
        hint={
          minor === null
            ? t(`form.${field}Hint`)
            : t('form.preview', { amount: formatAmount(minor, currency, locale) })
        }
        error={isChecked && isWrong ? t('form.badAmount') : undefined}
        onChange={(event) => {
          setDraft({ ...draft, [field]: event.target.value });
        }}
      />
    );
  };

  return (
    <FormDialog
      title={t(base ? 'edit' : 'new')}
      submitLabel={t(base ? 'form.save' : 'form.create')}
      onClose={onClose}
      isSaving={saving.isPending}
      error={saving.error}
      onSubmit={submit}
    >
      <TextField
        label={t('field.code')}
        hint={t('form.codeHint')}
        required
        maxLength={24}
        dir="ltr"
        value={draft.code}
        error={
          isChecked && !COST_CODE_PATTERN.test(draft.code.trim().toUpperCase())
            ? t('form.badCode')
            : undefined
        }
        onChange={(event) => {
          setDraft({ ...draft, code: event.target.value });
        }}
      />
      <TextField
        label={t('field.name')}
        required
        maxLength={BUDGET_NAME_MAX}
        value={draft.name}
        error={isChecked && draft.name.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setDraft({ ...draft, name: event.target.value });
        }}
      />
      {amountField('budget', true)}
      {amountField('forecast', false)}
    </FormDialog>
  );
}
