import {
  CONTRACT_FORMS,
  PRICING_BASES,
  type ContractForm,
  type ContractKind,
  type PricingBasis,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';

/** The kinds with a standard form and a pricing basis. */
export const HAS_TERMS: readonly ContractKind[] = ['main', 'subcontract'];

export interface Terms {
  readonly reference: string;
  readonly title: string;
  readonly contractForm: ContractForm | '';
  readonly pricingBasis: PricingBasis | '';
}

export function TermFields({
  terms,
  onChange,
  hasTerms,
  isNew,
  referenceError,
}: {
  readonly terms: Terms;
  readonly onChange: (next: Terms) => void;
  readonly hasTerms: boolean;
  readonly isNew: boolean;
  readonly referenceError?: string | undefined;
}) {
  const { t } = useTranslation('contracts');
  return (
    <>
      <TextField
        label={t('form.title')}
        maxLength={200}
        value={terms.title}
        onChange={(event) => {
          onChange({ ...terms, title: event.target.value });
        }}
      />
      <TextField
        label={t('form.reference')}
        {...(isNew ? { hint: t('form.referenceHint') } : {})}
        maxLength={60}
        value={terms.reference}
        error={referenceError}
        onChange={(event) => {
          onChange({ ...terms, reference: event.target.value });
        }}
      />
      {hasTerms && (
        <>
          <Select
            label={t('form.contractForm')}
            value={terms.contractForm}
            placeholder={t('form.notStated')}
            options={CONTRACT_FORMS.map((value) => ({ value, label: t(`contractForm.${value}`) }))}
            onChange={(event) => {
              onChange({ ...terms, contractForm: event.target.value as ContractForm | '' });
            }}
          />
          <Select
            label={t('form.pricingBasis')}
            value={terms.pricingBasis}
            placeholder={t('form.notStated')}
            options={PRICING_BASES.map((value) => ({ value, label: t(`pricingBasis.${value}`) }))}
            onChange={(event) => {
              onChange({ ...terms, pricingBasis: event.target.value as PricingBasis | '' });
            }}
          />
        </>
      )}
    </>
  );
}
