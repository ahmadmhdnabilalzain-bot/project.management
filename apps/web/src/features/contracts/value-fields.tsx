import type { ContractValueInput, ContractValueView } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { amountText, formatAmount, parseAmount } from './money';

export interface ValueDraft {
  readonly currency: string;
  readonly sum: string;
  readonly sumAed: string;
}

export type ValueErrors = Partial<Record<keyof ValueDraft, 'badCurrency' | 'badAmount'>>;

export function valueDraft(value?: ContractValueView): ValueDraft {
  if (!value) return { currency: 'AED', sum: '', sumAed: '' };
  const { currency, contractSumMinor, contractSumAedMinor } = value;
  return {
    currency,
    sum: amountText(contractSumMinor, currency),
    sumAed: amountText(contractSumAedMinor, 'AED'),
  };
}

/** A code the browser can format amounts in. */
const isCurrency = (code: string) => /^[A-Z]{3}$/.test(code);

/** What to send, or what is wrong with each field. */
export function readValue(draft: ValueDraft): {
  readonly value?: ContractValueInput;
  readonly errors: ValueErrors;
} {
  const { currency } = draft;
  if (!isCurrency(currency)) return { errors: { currency: 'badCurrency' } };
  const sum = parseAmount(draft.sum, currency);
  // For a contract in dirhams the two amounts are one (glossary C-33).
  const sumAed = currency === 'AED' ? sum : parseAmount(draft.sumAed, 'AED');
  if (sum === null || sumAed === null) {
    return {
      errors: {
        ...(sum === null ? { sum: 'badAmount' } : {}),
        ...(sumAed === null ? { sumAed: 'badAmount' } : {}),
      },
    };
  }
  return { value: { currency, contractSumMinor: sum, contractSumAedMinor: sumAed }, errors: {} };
}

export function ValueFields({
  draft,
  errors,
  onChange,
}: {
  readonly draft: ValueDraft;
  readonly errors: ValueErrors;
  readonly onChange: (next: ValueDraft) => void;
}) {
  const { t } = useTranslation('contracts');
  const { locale } = useFormatters();
  /** What would be saved, in words the person can check before saving it. */
  const preview = (text: string, currency: string) => {
    const minor = isCurrency(currency) ? parseAmount(text, currency) : null;
    if (minor === null) return undefined;
    return t('value.preview', { amount: formatAmount(minor, currency, locale) });
  };
  const words = (field: keyof ValueDraft) => {
    const error = errors[field];
    return error ? t(`value.${error}`) : undefined;
  };
  return (
    <>
      <TextField
        label={t('value.currency')}
        hint={t('value.currencyHint')}
        dir="ltr"
        maxLength={3}
        value={draft.currency}
        error={words('currency')}
        onChange={(event) => {
          onChange({ ...draft, currency: event.target.value.toUpperCase() });
        }}
      />
      <TextField
        label={t('value.amount')}
        inputMode="decimal"
        dir="ltr"
        value={draft.sum}
        hint={preview(draft.sum, draft.currency)}
        error={words('sum')}
        onChange={(event) => {
          onChange({ ...draft, sum: event.target.value });
        }}
      />
      {draft.currency !== 'AED' && (
        <TextField
          label={t('value.amountAed')}
          inputMode="decimal"
          dir="ltr"
          value={draft.sumAed}
          hint={preview(draft.sumAed, 'AED')}
          error={words('sumAed')}
          onChange={(event) => {
            onChange({ ...draft, sumAed: event.target.value });
          }}
        />
      )}
    </>
  );
}
