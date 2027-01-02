import type { BackChargeDetail } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, PageHeader } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { formatAmount } from '../contracts/money';
import { StatusBadge } from './badge';
import { ChargeDialog } from './charge-dialog';
import { Facts, type Fact } from './facts';
import { SUBCONTRACT_PATH, SUBCONTRACTS_PATH } from './paths';
import { useBackCharge, useChangeBackCharge, useSubcontract } from './queries';
import { RecordState } from './record-state';
import { AnswerDialog, NotifyDialog, WithdrawDialog, type StepProps } from './step-dialogs';

export function BackChargePage() {
  const projectId = useProjectId() ?? '';
  const { backChargeId = '' }: { backChargeId?: string } = useParams({ strict: false });
  const { data, error, refetch } = useBackCharge(useSignedInUser(), projectId, backChargeId);
  const { t } = useTranslation('subcontracts');
  if (data) return <Charge key={data.id} projectId={projectId} item={data} />;
  return (
    <RecordState error={error} title={t('detail.errorTitle')} onRetry={() => void refetch()} />
  );
}

function useFacts(item: BackChargeDetail): readonly Fact[] {
  const { t } = useTranslation('subcontracts');
  const format = useFormatters();
  const date = (value: string) => format.date(new Date(value));
  const money = (minor: number) => <bdi>{formatAmount(minor, item.currency, format.locale)}</bdi>;
  const text = (value: string) => <bdi>{value}</bdi>;
  return [
    { label: t('field.cause'), value: text(item.cause) },
    { label: t('field.evidence'), value: text(item.evidence) },
    { label: t('field.costedBasis'), value: text(item.costedBasis) },
    { label: t('field.amount'), value: money(item.amountMinor) },
    item.agreedAmountMinor !== null && {
      label: t('field.agreed'),
      value: money(item.agreedAmountMinor),
    },
    { label: t('field.raisedOn'), value: date(item.raisedAt) },
    item.notifiedOn && { label: t('field.notifiedOn'), value: date(item.notifiedOn) },
    item.responseDueOn && { label: t('field.responseDueOn'), value: date(item.responseDueOn) },
    item.answeredOn && { label: t('field.answeredOn'), value: date(item.answeredOn) },
    item.answerNote && { label: t('field.answerNote'), value: text(item.answerNote) },
    item.withdrawnReason && { label: t('field.reason'), value: text(item.withdrawnReason) },
  ].filter((fact) => !!fact);
}

type Open = 'change' | 'notify' | 'answer' | 'withdraw';

function Charge({
  projectId,
  item,
}: {
  readonly projectId: string;
  readonly item: BackChargeDetail;
}) {
  const { t } = useTranslation('subcontracts');
  useDocumentTitle(item.ref);
  const facts = useFacts(item);
  const subcontract = useSubcontract(useSignedInUser(), projectId, item.contractId);
  const reference = subcontract.data?.reference;
  const [open, setOpen] = useState<Open>();
  const close = () => {
    setOpen(undefined);
  };
  const button = (kind: Open) => (
    <Button
      variant="secondary"
      onClick={() => {
        setOpen(kind);
      }}
    >
      {t(`charge.${kind}`)}
    </Button>
  );
  const dialog = { projectId, item, onClose: close };

  return (
    <>
      <PageHeader
        title={item.ref}
        breadcrumbs={[
          { label: t('title'), to: SUBCONTRACTS_PATH.replace('$projectId', projectId) },
          ...(reference === undefined
            ? []
            : [
                {
                  label: reference,
                  to: SUBCONTRACT_PATH.replace('$projectId', projectId).replace(
                    '$contractId',
                    item.contractId,
                  ),
                },
              ]),
          { label: item.ref },
        ]}
        subtitle={<StatusBadge status={item.status} />}
        actions={
          <>
            {item.canChange && button('change')}
            {item.canNotify && button('notify')}
            {item.canAnswer && button('answer')}
            {item.canWithdraw && button('withdraw')}
          </>
        }
      />
      <Card title={t('detail.title')}>
        <Facts facts={facts} />
      </Card>
      {open === 'change' && <ChangeDialog {...dialog} />}
      {open === 'notify' && <NotifyDialog {...dialog} />}
      {open === 'answer' && <AnswerDialog {...dialog} />}
      {open === 'withdraw' && <WithdrawDialog {...dialog} />}
    </>
  );
}

function ChangeDialog({ projectId, item, onClose }: StepProps) {
  const { t } = useTranslation('subcontracts');
  const change = useChangeBackCharge(useSignedInUser(), projectId, item.id);
  const [ifMatch] = useState(item.rowVersion);
  return (
    <ChargeDialog
      title={t('charge.change')}
      stored={item}
      isSaving={change.isPending}
      error={change.error}
      onClose={onClose}
      onSave={(body) => {
        change.mutate({ change: { kind: 'change', body }, ifMatch }, { onSuccess: onClose });
      }}
    />
  );
}
