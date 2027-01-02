import {
  ADJUSTMENT_KINDS,
  adjustStockRequestSchema,
  issueStockRequestSchema,
  type InspectionNode,
  type StockBalance,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState, Select, TextArea, TextField } from '../../components/ui';
import { useNames } from '../deliveries/names';
import type { Movement } from './queries';

export type MovementKind = Movement['kind'];

/** An issue of goods to a work package, or a correction of the count with its reason. */
export function MovementDialog({
  kind,
  balance,
  workPackages,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly kind: MovementKind;
  readonly balance: StockBalance;
  readonly workPackages: readonly InspectionNode[];
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (movement: Movement) => void;
}) {
  const { t } = useTranslation('siteStock');
  const { path } = useNames();
  const form = useId();
  const [quantity, setQuantity] = useState('');
  const [wbsNodeId, setWbsNodeId] = useState('');
  const [adjustment, setAdjustment] = useState('');
  const [text, setText] = useState('');
  const [isTried, setTried] = useState(false);

  // An empty field is not a count of zero.
  const amount = quantity.trim() === '' ? Number.NaN : Number(quantity);
  const note = text.trim();
  const parsed: { movement?: Movement; wrong: ReadonlySet<string> } = (() => {
    const result =
      kind === 'issue'
        ? issueStockRequestSchema.safeParse({
            quantity: amount,
            wbsNodeId,
            ...(note === '' ? {} : { note }),
          })
        : adjustStockRequestSchema.safeParse({ delta: amount, kind: adjustment, reason: note });
    if (!result.success) {
      return { wrong: new Set(result.error.issues.map((issue) => String(issue.path[0]))) };
    }
    return { movement: { kind, body: result.data } as Movement, wrong: new Set<string>() };
  })();
  const errorOf = (field: string) => (isTried && parsed.wrong.has(field) ? t('wrong') : undefined);

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (parsed.movement) onSave(parsed.movement);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t(`${kind}.title`)}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t(`${kind}.confirm`)}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <p className="text-sm text-text-muted">
          {t('onHandNow', { quantity: balance.onHand, unit: balance.uom })}
        </p>
        <TextField
          label={t(`${kind}.quantity`, { unit: balance.uom })}
          hint={kind === 'adjust' ? t('adjust.hint') : undefined}
          inputMode={kind === 'issue' ? 'decimal' : 'text'}
          value={quantity}
          error={errorOf(kind === 'issue' ? 'quantity' : 'delta')}
          onChange={(event) => {
            setQuantity(event.target.value);
          }}
        />
        {kind === 'issue' ? (
          <Select
            label={t('issue.workPackage')}
            placeholder={t('choose')}
            value={wbsNodeId}
            error={errorOf('wbsNodeId')}
            options={workPackages.map((node) => ({ value: node.id, label: path(node) }))}
            onChange={(event) => {
              setWbsNodeId(event.target.value);
            }}
          />
        ) : (
          <Select
            label={t('adjust.kind')}
            placeholder={t('choose')}
            value={adjustment}
            error={errorOf('kind')}
            options={ADJUSTMENT_KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))}
            onChange={(event) => {
              setAdjustment(event.target.value);
            }}
          />
        )}
        <TextArea
          label={t(kind === 'issue' ? 'issue.note' : 'adjust.reason')}
          value={text}
          error={errorOf(kind === 'issue' ? 'note' : 'reason')}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </form>
      {error !== null && error !== undefined && (
        <ErrorState
          title={t('failed')}
          description={t(
            error instanceof ApiError && error.code === 'STOCK_INSUFFICIENT'
              ? 'notEnough'
              : 'failedBody',
          )}
          error={error}
          headingLevel={3}
        />
      )}
    </Dialog>
  );
}
