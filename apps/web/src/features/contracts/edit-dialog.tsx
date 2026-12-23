import type { Contract, UpdateContract } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSignedInUser } from '../auth/session-context';
import { useUpdateContract } from './contract-queries';
import { FormDialog } from './form-dialog';
import { HAS_TERMS, TermFields, type Terms } from './term-fields';

export function EditDialog({
  projectId,
  contract,
  onClose,
}: {
  readonly projectId: string;
  readonly contract: Contract;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('contracts');
  const user = useSignedInUser();
  const update = useUpdateContract(user, projectId, contract.id);
  // The record as this form started from it: only what the person changes against it is sent.
  const [base] = useState(contract);
  const [terms, setTerms] = useState<Terms>({
    reference: base.reference,
    title: base.title ?? '',
    contractForm: base.contractForm ?? '',
    pricingBasis: base.pricingBasis ?? '',
  });
  const [isChecked, setChecked] = useState(false);

  const submit = () => {
    setChecked(true);
    const reference = terms.reference.trim();
    if (reference === '') return;
    const next = {
      reference,
      title: terms.title.trim() || null,
      contractForm: terms.contractForm || null,
      pricingBasis: terms.pricingBasis || null,
    };
    const changed = Object.fromEntries(
      Object.entries(next).filter(([field, now]) => base[field as keyof typeof next] !== now),
    ) as UpdateContract;
    if (Object.keys(changed).length === 0) {
      onClose();
      return;
    }
    update.mutate({ body: changed, ifMatch: base.rowVersion }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t('form.editTitle')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={update.isPending}
      error={update.error}
      onSubmit={submit}
    >
      <TermFields
        terms={terms}
        onChange={setTerms}
        hasTerms={HAS_TERMS.includes(base.kind)}
        isNew={false}
        referenceError={isChecked && terms.reference.trim() === '' ? t('form.required') : undefined}
      />
    </FormDialog>
  );
}
