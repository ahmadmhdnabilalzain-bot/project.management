import { createPaymentClaimSchema, type PaymentClaimDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useCreateClaim, useMainContracts } from './queries';

type Errors = Partial<Record<'contractId' | 'claimNo' | 'periodFrom' | 'periodTo', string>>;

/** A new claim of the contractor's own main contract. The number may be named, or is the next. */
export function CreateDialog({
  projectId,
  onClose,
  onCreated,
}: {
  readonly projectId: string;
  readonly onClose: () => void;
  readonly onCreated: (claim: PaymentClaimDetail) => void;
}) {
  const { t } = useTranslation('payment-claims');
  const user = useSignedInUser();
  const contracts = useMainContracts(user, projectId);
  const create = useCreateClaim(user, projectId);
  const [draft, setDraft] = useState({
    contractId: '',
    claimNo: '',
    periodFrom: '',
    periodTo: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const options = contracts.data ?? [];
  // With one contract there is nothing to choose.
  const contractId = draft.contractId || (options.length === 1 ? (options[0]?.id ?? '') : '');

  const submit = () => {
    const read = createPaymentClaimSchema.safeParse({
      contractId,
      ...(draft.claimNo === '' ? {} : { claimNo: Number(draft.claimNo) }),
      periodFrom: draft.periodFrom,
      periodTo: draft.periodTo,
    });
    if (!read.success) {
      const next: Errors = {};
      for (const issue of read.error.issues) {
        const field = issue.path[0] as keyof Errors;
        // The one rule across two fields has its own words.
        next[field] = t(issue.code === 'custom' ? 'form.periodOrder' : `form.bad.${field}`);
      }
      setErrors(next);
      return;
    }
    setErrors({});
    create.mutate(read.data, {
      onSuccess: (claim) => {
        onClose();
        onCreated(claim);
      },
    });
  };

  return (
    <FormDialog
      title={t('new')}
      submitLabel={t('form.create')}
      onClose={onClose}
      onSubmit={submit}
      isSaving={create.isPending}
      error={create.error}
    >
      {contracts.error && (
        <ErrorState
          title={t('form.contractsError')}
          error={contracts.error}
          onRetry={() => void contracts.refetch()}
          headingLevel={3}
        />
      )}
      <Select
        label={t('form.contract')}
        placeholder={t('form.chooseContract')}
        options={options.map((contract) => ({ value: contract.id, label: contract.reference }))}
        value={contractId}
        error={errors.contractId}
        onChange={(event) => {
          setDraft({ ...draft, contractId: event.target.value });
        }}
      />
      <TextField
        type="date"
        label={t('form.periodFrom')}
        value={draft.periodFrom}
        error={errors.periodFrom}
        onChange={(event) => {
          setDraft({ ...draft, periodFrom: event.target.value });
        }}
      />
      <TextField
        type="date"
        label={t('form.periodTo')}
        value={draft.periodTo}
        error={errors.periodTo}
        onChange={(event) => {
          setDraft({ ...draft, periodTo: event.target.value });
        }}
      />
      <TextField
        label={t('form.claimNo')}
        hint={t('form.claimNoHint')}
        inputMode="numeric"
        dir="ltr"
        value={draft.claimNo}
        error={errors.claimNo}
        onChange={(event) => {
          setDraft({ ...draft, claimNo: event.target.value });
        }}
      />
    </FormDialog>
  );
}
