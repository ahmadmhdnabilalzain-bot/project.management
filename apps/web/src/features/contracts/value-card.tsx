import type { ContractValueView } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useContractValue, useSetValue } from './contract-queries';
import { FormDialog } from './form-dialog';
import { formatAmount } from './money';
import { readValue, ValueFields, valueDraft, type ValueErrors } from './value-fields';

interface ValueCardProps {
  readonly projectId: string;
  readonly contractId: string;
  readonly canWrite: boolean;
}

/** Drawn only from what the value route answers: a refusal leaves no trace on the page. */
export function ValueCard({ projectId, contractId, canWrite }: ValueCardProps) {
  const { t } = useTranslation('contracts');
  const format = useFormatters();
  const user = useSignedInUser();
  const { data, error, refetch, isPending } = useContractValue(user, projectId, contractId, true);
  const [isEditing, setEditing] = useState(false);
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 403) return null;
  const isNotEntered = status === 404;
  // Until the server has answered, nothing says that there is anything to show.
  if (isPending) return null;

  const rows = data && [
    { label: t('value.sum'), amount: data.contractSumMinor, currency: data.currency },
    ...(data.currency === 'AED'
      ? []
      : [{ label: t('value.sumAed'), amount: data.contractSumAedMinor, currency: 'AED' }]),
  ];

  return (
    <Card title={t('value.title')}>
      {error && !isNotEntered ? (
        <ErrorState
          title={t('value.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          headingLevel={3}
        />
      ) : null}
      {!data && !error && <Skeleton />}
      {isNotEntered && <p className="text-text-muted">{t('value.none')}</p>}
      {rows && (
        <dl className="flex flex-col gap-2">
          {rows.map(({ label, amount, currency }) => (
            <div key={label}>
              <dt className="text-sm text-text-muted">{label}</dt>
              <dd className="text-xl font-medium">
                <bdi>{formatAmount(amount, currency, format.locale)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {canWrite && (data !== undefined || isNotEntered) && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(data ? 'value.change' : 'value.record')}
        </Button>
      )}
      {isEditing && (
        <ValueDialog
          projectId={projectId}
          contractId={contractId}
          value={data}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Card>
  );
}

function ValueDialog({
  projectId,
  contractId,
  value,
  onClose,
}: {
  readonly projectId: string;
  readonly contractId: string;
  readonly value: ContractValueView | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('contracts');
  const user = useSignedInUser();
  const save = useSetValue(user, projectId, contractId);
  const [draft, setDraft] = useState(() => valueDraft(value));
  const [errors, setErrors] = useState<ValueErrors>({});
  const [ifMatch] = useState(value?.rowVersion);

  return (
    <FormDialog
      title={t(value ? 'value.change' : 'value.record')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => {
        const read = readValue(draft);
        setErrors(read.errors);
        if (!read.value) return;
        save.mutate(
          { body: read.value, ...(ifMatch === undefined ? {} : { ifMatch }) },
          { onSuccess: onClose },
        );
      }}
    >
      <ValueFields draft={draft} errors={errors} onChange={setDraft} />
    </FormDialog>
  );
}
