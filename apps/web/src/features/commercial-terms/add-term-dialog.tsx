import {
  isPeriodTerm,
  PAYMENT_DUE_BASES,
  TERM_CLAUSE_MAX,
  TERM_KEYS,
  TERM_TEXT_MAX,
  type TermKey,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useAddToContract } from './queries';
import { parseDays } from './term-input';

export function AddTermDialog({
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
  const [key, setKey] = useState<TermKey | ''>('');
  const [value, setValue] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [clause, setClause] = useState('');
  const [isChecked, setChecked] = useState(false);
  const isPeriod = key !== '' && isPeriodTerm(key);
  const isBasis = key === 'payment_due_basis';
  const required = (text: string) =>
    isChecked && text.trim() === '' ? t('form.required') : undefined;

  const submit = () => {
    setChecked(true);
    const days = isPeriod ? parseDays(value) : null;
    const isMissing = [value, effectiveFrom, clause].some((text) => text.trim() === '');
    if (key === '' || isMissing || (isPeriod && days === null)) return;
    const body = {
      key,
      effectiveFrom,
      clause: clause.trim(),
      ...(days === null ? { text: value.trim() } : { days }),
    };
    add.mutate({ kind: 'term', body }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t('terms.add')}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={add.isPending}
      error={add.error}
      onSubmit={submit}
    >
      <p className="text-text-muted">{t('terms.correction')}</p>
      <Select
        label={t('field.term')}
        required
        placeholder={t('form.choose')}
        value={key}
        error={required(key)}
        options={TERM_KEYS.map((term) => ({ value: term, label: t(`term.${term}`) }))}
        onChange={(event) => {
          setKey(event.target.value as TermKey | '');
          setValue('');
        }}
      />
      {isBasis ? (
        <Select
          label={t('field.basis')}
          required
          placeholder={t('form.choose')}
          value={value}
          error={required(value)}
          options={PAYMENT_DUE_BASES.map((basis) => ({
            value: basis,
            label: t(`basis.${basis}`),
          }))}
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
      ) : (
        <TextField
          label={t(isPeriod ? 'field.days' : 'field.wording')}
          hint={isPeriod ? undefined : t('form.noAmounts')}
          inputMode={isPeriod ? 'numeric' : 'text'}
          maxLength={TERM_TEXT_MAX}
          required
          value={value}
          error={
            isChecked && isPeriod && value !== '' && parseDays(value) === null
              ? t('form.badDays')
              : required(value)
          }
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
      )}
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
