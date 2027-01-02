import {
  receiveDeliveryRequestSchema,
  type Delivery,
  type ReceiveDeliveryRequest,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextField } from '../../components/ui';
import { CommandError } from './command-error';

/** What arrived, line by line. Nothing is filled in: the person counts. */
export function ReceiveDialog({
  delivery,
  isBusy,
  error,
  onClose,
  onReceive,
}: {
  readonly delivery: Delivery;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onReceive: (body: ReceiveDeliveryRequest) => void;
}) {
  const { t } = useTranslation('deliveries');
  const form = useId();
  const [quantities, setQuantities] = useState<Readonly<Record<string, string>>>({});
  const [batches, setBatches] = useState<Readonly<Record<string, string>>>({});
  const [noteNo, setNoteNo] = useState(delivery.deliveryNoteNo ?? '');
  const [wrong, setWrong] = useState<ReadonlySet<string>>(new Set());

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    const parsed = receiveDeliveryRequestSchema.safeParse({
      lines: delivery.lines.map((line) => {
        const batchNo = batches[line.id]?.trim();
        const quantity = quantities[line.id]?.trim() ?? '';
        return {
          lineId: line.id,
          // An empty field is not a count of zero.
          receivedQty: quantity === '' ? Number.NaN : Number(quantity),
          ...(batchNo ? { batchNo } : {}),
        };
      }),
      ...(noteNo.trim() === '' ? {} : { deliveryNoteNo: noteNo.trim() }),
    });
    setWrong(
      new Set(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'))),
    );
    if (parsed.success) onReceive(parsed.data);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('receive.title')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('receive.confirm')}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <p className="text-sm text-text-muted">{t('receive.hint')}</p>
        {delivery.lines.map((line, index) => (
          <fieldset
            key={line.id}
            className="flex flex-col gap-3 rounded-card border border-card-line p-3"
          >
            <legend className="px-1 font-medium">
              <bdi>{line.description}</bdi>
            </legend>
            <TextField
              label={t('receivedQty', { unit: line.uom })}
              hint={t('receive.expected', { quantity: line.expectedQty, unit: line.uom })}
              inputMode="decimal"
              value={quantities[line.id] ?? ''}
              error={wrong.has(`lines.${String(index)}.receivedQty`) ? t('form.wrong') : undefined}
              onChange={(event) => {
                setQuantities((now) => ({ ...now, [line.id]: event.target.value }));
              }}
            />
            <TextField
              label={t('batchNo')}
              value={batches[line.id] ?? ''}
              onChange={(event) => {
                setBatches((now) => ({ ...now, [line.id]: event.target.value }));
              }}
            />
          </fieldset>
        ))}
        <TextField
          label={t('noteNo')}
          value={noteNo}
          onChange={(event) => {
            setNoteNo(event.target.value);
          }}
        />
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
