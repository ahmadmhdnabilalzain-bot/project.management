import type { RiskCost, RiskCostInput } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { amountText, formatAmount, parseAmount } from '../contracts/money';
import { FormDialog } from './form-dialog';
import { useRiskCost, useSetRiskCost } from './queries';

/** The risk register's money is dirhams. */
const CURRENCY = 'AED';

/** Shown to the company that owns the risk only; the server answers nobody else. */
export function CostCard({
  projectId,
  riskId,
  canWrite,
}: {
  readonly projectId: string;
  readonly riskId: string;
  readonly canWrite: boolean;
}) {
  const { t } = useTranslation('risks');
  const { locale } = useFormatters();
  const { data, error, refetch, isPending } = useRiskCost(useSignedInUser(), projectId, riskId);
  const [isEditing, setEditing] = useState(false);
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 403) return null;
  const isNotEntered = status === 404;
  if (isPending) return null;
  const rows = data && [
    { label: t('cost.impact'), amount: data.costImpactMinor },
    { label: t('cost.contingency'), amount: data.contingencyMinor },
  ];

  return (
    <Card title={t('cost.title')}>
      {error && !isNotEntered ? (
        <ErrorState
          title={t('cost.errorTitle')}
          error={error}
          onRetry={() => void refetch()}
          headingLevel={3}
        />
      ) : null}
      {isNotEntered && <p className="text-text-muted">{t('cost.none')}</p>}
      {rows && (
        <dl className="flex flex-col gap-2">
          {rows.map(({ label, amount }) => (
            <div key={label}>
              <dt className="text-sm text-text-muted">{label}</dt>
              <dd className="text-xl font-medium">
                <bdi>{formatAmount(amount, data.currency, locale)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-2 text-sm text-text-muted">{t('cost.onlyYours')}</p>
      {canWrite && (data !== undefined || isNotEntered) && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(data ? 'cost.change' : 'cost.record')}
        </Button>
      )}
      {isEditing && (
        <CostDialog
          projectId={projectId}
          riskId={riskId}
          cost={data}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </Card>
  );
}

function CostDialog({
  projectId,
  riskId,
  cost,
  onClose,
}: {
  readonly projectId: string;
  readonly riskId: string;
  readonly cost: RiskCost | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('risks');
  const { locale } = useFormatters();
  const save = useSetRiskCost(useSignedInUser(), projectId, riskId);
  const currency = cost?.currency ?? CURRENCY;
  const [draft, setDraft] = useState(() => ({
    impact: cost ? amountText(cost.costImpactMinor, currency) : '',
    contingency: cost ? amountText(cost.contingencyMinor, currency) : '',
  }));
  const [isChecked, setChecked] = useState(false);
  const [ifMatch] = useState(cost?.rowVersion);

  const submit = () => {
    setChecked(true);
    const impact = parseAmount(draft.impact, currency);
    const contingency = parseAmount(draft.contingency, currency);
    if (impact === null || contingency === null) return;
    const body: RiskCostInput = {
      currency,
      costImpactMinor: impact,
      contingencyMinor: contingency,
    };
    save.mutate({ body, ...(ifMatch === undefined ? {} : { ifMatch }) }, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t(cost ? 'cost.change' : 'cost.record')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={submit}
    >
      {(['impact', 'contingency'] as const).map((field) => {
        const minor = parseAmount(draft[field], currency);
        return (
          <TextField
            key={field}
            label={t(`cost.${field}In`, { currency })}
            required
            inputMode="decimal"
            dir="ltr"
            value={draft[field]}
            hint={
              minor === null
                ? undefined
                : t('cost.preview', { amount: formatAmount(minor, currency, locale) })
            }
            error={isChecked && minor === null ? t('cost.badAmount') : undefined}
            onChange={(event) => {
              setDraft({ ...draft, [field]: event.target.value });
            }}
          />
        );
      })}
    </FormDialog>
  );
}
