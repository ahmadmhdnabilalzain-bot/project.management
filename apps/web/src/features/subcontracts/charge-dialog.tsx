import { SUBCONTRACT_TEXT_MAX, type BackChargeDetail, type RaiseBackCharge } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextArea, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { amountText, formatAmount, parseAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';

/** The currency a new charge is made in; a stored one keeps its own. */
const CURRENCY = 'AED';
const TEXTS = ['cause', 'evidence', 'costedBasis'] as const;

/** What a back-charge states, when it is raised and while it is corrected. */
export function ChargeDialog({
  title,
  stored,
  isSaving,
  error,
  onClose,
  onSave,
}: {
  readonly title: string;
  readonly stored?: BackChargeDetail;
  readonly isSaving: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: RaiseBackCharge) => void;
}) {
  const { t } = useTranslation('subcontracts');
  const { locale } = useFormatters();
  const currency = stored?.currency ?? CURRENCY;
  const [texts, setTexts] = useState({
    cause: stored?.cause ?? '',
    evidence: stored?.evidence ?? '',
    costedBasis: stored?.costedBasis ?? '',
  });
  const [amount, setAmount] = useState(stored ? amountText(stored.amountMinor, currency) : '');
  const [isChecked, setChecked] = useState(false);
  const minor = parseAmount(amount, currency);
  const isAmount = minor !== null && minor > 0;

  return (
    <FormDialog
      title={title}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={isSaving}
      error={error}
      onSubmit={() => {
        setChecked(true);
        if (!isAmount || TEXTS.some((field) => texts[field].trim() === '')) return;
        onSave({ ...texts, amountMinor: minor, currency });
      }}
    >
      <p className="text-text-muted">{t('charge.onlyYours')}</p>
      {TEXTS.map((field) => (
        <TextArea
          key={field}
          label={t(`field.${field}`)}
          required
          dir="auto"
          maxLength={SUBCONTRACT_TEXT_MAX}
          error={isChecked && texts[field].trim() === '' ? t('form.required') : undefined}
          value={texts[field]}
          onChange={(event) => {
            setTexts({ ...texts, [field]: event.target.value });
          }}
        />
      ))}
      <TextField
        label={t('field.amountIn', { currency })}
        required
        inputMode="decimal"
        dir="ltr"
        value={amount}
        hint={
          isAmount
            ? t('form.preview', { amount: formatAmount(minor, currency, locale) })
            : undefined
        }
        error={isChecked && !isAmount ? t('form.badAmount') : undefined}
        onChange={(event) => {
          setAmount(event.target.value);
        }}
      />
    </FormDialog>
  );
}
