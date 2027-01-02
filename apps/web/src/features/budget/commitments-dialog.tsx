import { BUDGET_ALLOCATIONS_MAX, type Budget, type CostCode } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { amountText } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { readAmount } from './money';
import { usePutCommitments } from './queries';

/** What of each contract the company employs is committed on one code; empty means nothing. */
export function CommitmentsDialog({
  projectId,
  currency,
  code,
  contracts,
  onClose,
}: {
  readonly projectId: string;
  readonly currency: string;
  readonly code: CostCode;
  readonly contracts: Budget['contractChoices'];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('budget');
  const save = usePutCommitments(useSignedInUser(), projectId, code.id);
  const [base] = useState(code);
  // A contract committed earlier stays listed, so that it can be taken off.
  const [rows] = useState(() => [
    ...new Map([...contracts, ...base.allocations].map((row) => [row.contractId, row])).values(),
  ]);
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      base.allocations.map((row) => [row.contractId, amountText(row.amountMinor, currency)]),
    ),
  );
  const [isChecked, setChecked] = useState(false);
  const entered = rows
    .map((row) => ({ contractId: row.contractId, text: (draft[row.contractId] ?? '').trim() }))
    .filter((row) => row.text !== '');
  const allocations = entered.map((row) => ({
    contractId: row.contractId,
    amountMinor: readAmount(row.text, currency),
  }));
  const isTooMany = entered.length > BUDGET_ALLOCATIONS_MAX;

  return (
    <FormDialog
      title={t('commitments.title', { code: base.code })}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => {
        setChecked(true);
        const ready = allocations.flatMap(({ contractId, amountMinor }) =>
          amountMinor === null || amountMinor === 0 ? [] : [{ contractId, amountMinor }],
        );
        if (isTooMany || allocations.some((row) => row.amountMinor === null)) return;
        save.mutate(
          { body: { allocations: ready }, ifMatch: base.rowVersion },
          { onSuccess: onClose },
        );
      }}
    >
      <p className="text-text-muted">{t('commitments.hint', { currency })}</p>
      {rows.length === 0 && <p>{t('commitments.noContracts')}</p>}
      {isTooMany && (
        <p role="alert">{t('commitments.tooMany', { count: BUDGET_ALLOCATIONS_MAX })}</p>
      )}
      {rows.map((row) => {
        const text = (draft[row.contractId] ?? '').trim();
        return (
          <TextField
            key={row.contractId}
            label={`${row.reference}${row.title ? ` · ${row.title}` : ''} (${currency})`}
            inputMode="decimal"
            dir="ltr"
            value={draft[row.contractId] ?? ''}
            error={
              isChecked && text !== '' && readAmount(text, currency) === null
                ? t('form.badAmount')
                : undefined
            }
            onChange={(event) => {
              setDraft({ ...draft, [row.contractId]: event.target.value });
            }}
          />
        );
      })}
    </FormDialog>
  );
}
