import {
  isRateTerm,
  MONEY_TERM_KEYS,
  TERM_CLAUSE_MAX,
  type CreateMoneyTerm,
  type MoneyTermKey,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { parseAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { useAddToContract } from './queries';
import { parseRate } from './term-input';

const CURRENCIES = ['AED', 'USD', 'EUR', 'GBP', 'SAR'] as const;

export function AddMoneyTermDialog({
  projectId,
  contractId,
  onClose,
}: {
  readonly projectId: string;
  readonly contractId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('commercial-terms');
  const add = useAddToContract(useSignedInUser(), projectId, contractId);
  const [key, setKey] = useState<MoneyTermKey | ''>('');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState<string>(CURRENCIES[0]);
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [clause, setClause] = useState('');
  const [isChecked, setChecked] = useState(false);
  const isRate = key !== '' && isRateTerm(key);
  const read = () => (isRate ? parseRate(value) : parseAmount(value, currency));
  const required = (text: string) =>
    isChecked && text.trim() === '' ? t('form.required') : undefined;

  const submit = () => {
    setChecked(true);
    const number = read();
    if (key === '' || number === null || effectiveFrom === '' || clause.trim() === '') return;
    const body: CreateMoneyTerm = {
      key,
      effectiveFrom,
      clause: clause.trim(),
      ...(isRate ? { basisPoints: number } : { amountMinor: number, currency }),
    };
    add.mutate({ kind: 'money', body }, { onSuccess: onClose });
  };
  const bad = isChecked && value.trim() !== '' && read() === null;

  return (
    <FormDialog
      title={t('terms.addMoney')}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={add.isPending}
      error={add.error}
      onSubmit={submit}
    >
      <p className="text-text-muted">{t('terms.moneyIntro')}</p>
      <Select
        label={t('field.term')}
        required
        placeholder={t('form.choose')}
        value={key}
        error={required(key)}
        options={MONEY_TERM_KEYS.map((term) => ({ value: term, label: t(`term.${term}`) }))}
        onChange={(event) => {
          setKey(event.target.value as MoneyTermKey | '');
          setValue('');
        }}
      />
      {key !== '' && !isRate && (
        <Select
          label={t('field.currency')}
          value={currency}
          options={CURRENCIES.map((code) => ({ value: code, label: code }))}
          onChange={(event) => {
            setCurrency(event.target.value);
          }}
        />
      )}
      <TextField
        label={t(isRate ? 'field.rate' : 'field.amount')}
        inputMode="decimal"
        required
        value={value}
        error={bad ? t(isRate ? 'form.badRate' : 'form.badAmount') : required(value)}
        onChange={(event) => {
          setValue(event.target.value);
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          type="date"
          label={t('field.effectiveFrom')}
          required
          value={effectiveFrom}
          error={required(effectiveFrom)}
          onChange={(event) => {
            setEffectiveFrom(event.target.value);
          }}
        />
        <TextField
          label={t('field.clause')}
          hint={t('form.noAmounts')}
          required
          maxLength={TERM_CLAUSE_MAX}
          value={clause}
          error={required(clause)}
          onChange={(event) => {
            setClause(event.target.value);
          }}
        />
      </div>
    </FormDialog>
  );
}
