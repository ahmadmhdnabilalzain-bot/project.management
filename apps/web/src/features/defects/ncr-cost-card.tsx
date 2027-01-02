/**
 * What the report costs (G-24). The amount comes only from the cost route, which answers the two
 * companies of the contract; everyone else sees no more than that a decision was or was not taken.
 */
import { NCR_NO_CONTRACT_BASES, type NcrDetail, type NcrNoContractBasis } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, Select, TextArea, TextField } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount, parseAmount } from '../contracts/money';
import { useNcrCost, type NcrCommand } from './ncr-queries';
import { StepDialog } from './ncr-step-dialogs';

const CURRENCY = 'AED';
type CostAction = 'decideCost' | 'decideWithoutContract';

export function NcrCostCard({
  ncr,
  projectId,
  isBusy,
  error,
  onOpen,
  onSave,
}: {
  readonly ncr: NcrDetail;
  readonly projectId: string;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onOpen: () => void;
  readonly onSave: (command: NcrCommand, done: () => void) => void;
}) {
  const { t, i18n } = useTranslation('defects');
  const user = useSignedInUser();
  const can = useCan();
  const [asking, setAsking] = useState<CostAction>();
  const onContract = ncr.costState === 'decided' && ncr.noContractBasis === null;
  const cost = useNcrCost(user, projectId, ncr.id, onContract && can('ncr:view_cost'));
  const actions = (['decideCost', 'decideWithoutContract'] as const).filter((one) =>
    ncr.actions.includes(one),
  );
  if (ncr.costState !== 'pending_decision' && ncr.costState !== 'decided') return null;
  // A 404 says the caller is not a side of the contract; anything else is a failure to show.
  const failed =
    cost.error && !(cost.error instanceof ApiError && cost.error.status === 404)
      ? cost.error
      : null;

  return (
    <Card title={t('cost.title')}>
      <p>{t(`cost.state.${ncr.costState}`)}</p>
      {ncr.noContractBasis && (
        <p className="mt-2 break-words">
          {t(`cost.basis.${ncr.noContractBasis}`)} · <bdi>{ncr.noContractReason}</bdi>
        </p>
      )}
      {cost.data && (
        <div className="mt-2 break-words">
          <p className="font-medium">
            {cost.data.estimatedCostMinor === null
              ? t(`cost.basis.${cost.data.noChargeBasis ?? 'rework_at_own_cost'}`)
              : formatAmount(
                  cost.data.estimatedCostMinor,
                  cost.data.currency ?? CURRENCY,
                  i18n.resolvedLanguage ?? 'en',
                )}
          </p>
          <p className="text-sm text-text-muted">
            <bdi>{cost.data.reason}</bdi>
          </p>
        </div>
      )}
      {failed && (
        <ErrorState
          title={t('cost.loadFailed')}
          error={failed}
          onRetry={() => void cost.refetch()}
          headingLevel={3}
        />
      )}
      {actions.map((action) => (
        <Button
          key={action}
          className="mt-3"
          variant="secondary"
          onClick={() => {
            onOpen();
            setAsking(action);
          }}
        >
          {t(ncr.costState === 'decided' ? 'cost.replace' : 'cost.decide')}
        </Button>
      ))}
      {asking && (
        <CostDialog
          action={asking}
          isBusy={isBusy}
          error={error}
          onClose={() => {
            setAsking(undefined);
          }}
          onSave={(command) => {
            onSave(command, () => {
              setAsking(undefined);
            });
          }}
        />
      )}
    </Card>
  );
}

/** Under a contract, an estimate or no charge; without one, only why nothing is charged. */
function CostDialog({
  action,
  onSave,
  ...dialog
}: {
  readonly action: CostAction;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (command: NcrCommand) => void;
}) {
  const { t } = useTranslation('defects');
  const canEstimate = action === 'decideCost';
  const [decision, setDecision] = useState(canEstimate ? 'estimated' : 'none_required');
  const [basis, setBasis] = useState<NcrNoContractBasis>();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [isTried, setTried] = useState(false);
  const isEstimate = decision === 'estimated';
  const minor = parseAmount(amount, CURRENCY);

  return (
    <StepDialog
      {...dialog}
      title={t('cost.decide')}
      saveLabel={t('cost.save')}
      onSubmit={() => {
        setTried(true);
        const words = reason.trim();
        if (words === '') return;
        if (isEstimate) {
          if (minor === null) return;
          const estimate = {
            estimatedCostMinor: minor,
            currency: CURRENCY,
            reason: words,
          } as const;
          onSave({ kind: 'decideCost', body: { decision: 'estimated', ...estimate } });
          return;
        }
        if (!basis) return;
        onSave(
          canEstimate
            ? { kind: 'decideCost', body: { decision: 'none_required', basis, reason: words } }
            : { kind: 'decideWithoutContract', body: { basis, reason: words } },
        );
      }}
    >
      {canEstimate && (
        <Select
          label={t('cost.decision')}
          value={decision}
          options={(['estimated', 'none_required'] as const).map((value) => ({
            value,
            label: t(`cost.decisionOption.${value}`),
          }))}
          onChange={(event) => {
            setDecision(event.target.value);
          }}
        />
      )}
      {isEstimate ? (
        <TextField
          label={t('cost.amount')}
          inputMode="decimal"
          dir="ltr"
          value={amount}
          error={isTried && minor === null ? t('cost.badAmount') : undefined}
          onChange={(event) => {
            setAmount(event.target.value);
          }}
        />
      ) : (
        <Select
          label={t('cost.basisLabel')}
          value={basis ?? ''}
          error={isTried && !basis ? t('form.required') : undefined}
          placeholder={t('form.choose')}
          options={NCR_NO_CONTRACT_BASES.map((value) => ({
            value,
            label: t(`cost.basis.${value}`),
          }))}
          onChange={(event) => {
            setBasis(NCR_NO_CONTRACT_BASES.find((value) => value === event.target.value));
          }}
        />
      )}
      <TextArea
        label={t('cost.reason')}
        value={reason}
        error={isTried && reason.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </StepDialog>
  );
}
