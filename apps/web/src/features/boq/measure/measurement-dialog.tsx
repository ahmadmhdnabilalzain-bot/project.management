/** What a measurement is called, what multiplies it, and which item of a draft bill it feeds. */
import {
  updateBoqMeasurementSchema,
  type BoqMeasureKind,
  type BoqMeasurement,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextField } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { useBillItems, useBills } from '../boq-queries';
import { FormDialog } from '../form-dialog';
import type { Measure } from './use-measure';

export function MeasurementDialog({
  measure,
  kind,
  measurement,
}: {
  readonly measure: Measure;
  readonly kind: BoqMeasureKind;
  /** Left out for the outline just drawn. */
  readonly measurement?: BoqMeasurement;
}) {
  const { t } = useTranslation('boq');
  const { change, draft, page } = measure;
  const [label, setLabel] = useState(measurement?.label ?? '');
  const [multiplier, setMultiplier] = useState(String(measurement?.multiplier ?? ''));
  const [isDeduction, setDeduction] = useState(measurement?.isDeduction ?? false);
  const [billId, setBillId] = useState(measurement?.item?.billId ?? '');
  const [itemId, setItemId] = useState(measurement?.item?.itemId ?? '');
  const [faults, setFaults] = useState<readonly string[]>([]);

  const save = () => {
    const link = billId !== '' && itemId !== '' ? { billId, itemId } : null;
    const read = updateBoqMeasurementSchema.safeParse({
      label,
      multiplier: multiplier.trim() === '' ? null : Number(multiplier),
      isDeduction,
      link,
    });
    setFaults((read.error?.issues ?? []).map((issue) => String(issue.path[0])));
    if (!read.success) return;
    const kept = { onSuccess: measure.done };
    if (measurement) {
      change.mutate({ kind: 'update', measurement, body: read.data }, kept);
    } else if (draft) {
      const body = { ...read.data, page, kind, points: [...draft.points] };
      change.mutate({ kind: 'create', body }, kept);
    }
  };

  return (
    <FormDialog
      title={t(measurement ? 'measure.editTitle' : `measure.saveTitle.${kind}`)}
      submitLabel={t('form.save')}
      // Closing the question keeps the outline, so it can be finished or corrected.
      onClose={() => {
        change.reset();
        measure.setAsking(undefined);
      }}
      isSaving={change.isPending}
      error={change.error}
      onSubmit={save}
      extra={
        measurement && (
          <Button
            variant="secondary"
            onClick={() => {
              change.mutate({ kind: 'remove', measurement }, { onSuccess: measure.done });
            }}
          >
            {t('measure.remove')}
          </Button>
        )
      }
    >
      <TextField
        label={t('measure.label')}
        required
        value={label}
        error={faults.includes('label') ? t('measure.badLabel') : undefined}
        onChange={(event) => {
          setLabel(event.target.value);
        }}
      />
      <TextField
        label={t(`measure.multiplier.${kind}`)}
        inputMode="decimal"
        value={multiplier}
        error={faults.includes('multiplier') ? t('measure.badNumber') : undefined}
        onChange={(event) => {
          setMultiplier(event.target.value);
        }}
      />
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={isDeduction}
          onChange={(event) => {
            setDeduction(event.target.checked);
          }}
        />
        {t('measure.deduction')}
      </label>
      <ItemChoice
        projectId={measure.sheet.projectId}
        billId={billId}
        itemId={itemId}
        onBill={(next) => {
          setBillId(next);
          setItemId('');
        }}
        onItem={setItemId}
      />
    </FormDialog>
  );
}

function ItemChoice(props: {
  readonly projectId: string;
  readonly billId: string;
  readonly itemId: string;
  readonly onBill: (billId: string) => void;
  readonly onItem: (itemId: string) => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const bills = useBills(user, props.projectId);
  // Only a draft takes a new measurement; the one already linked stays offered.
  const offered = (bills.data?.items ?? []).filter(
    (bill) => bill.status === 'draft' || bill.id === props.billId,
  );
  return (
    <>
      <Select
        label={t('measure.bill')}
        value={props.billId}
        placeholder={t('measure.noItem')}
        options={offered.map((bill) => ({ value: bill.id, label: bill.title }))}
        onChange={(event) => {
          props.onBill(event.target.value);
        }}
      />
      {props.billId !== '' && <ItemOfBill key={props.billId} user={user} {...props} />}
    </>
  );
}

function ItemOfBill({
  user,
  projectId,
  billId,
  itemId,
  onItem,
}: {
  readonly user: Parameters<typeof useBillItems>[0];
  readonly projectId: string;
  readonly billId: string;
  readonly itemId: string;
  readonly onItem: (itemId: string) => void;
}) {
  const { t, i18n } = useTranslation('boq');
  const list = useBillItems(user, projectId, billId);
  const isArabic = i18n.language.startsWith('ar');
  return (
    <Select
      label={t('measure.item')}
      value={itemId}
      placeholder={t('measure.chooseItem')}
      options={(list.items ?? []).map((item) => ({
        value: item.id,
        label: `${item.itemNo} · ${(isArabic
          ? item.descriptionAr || item.descriptionEn
          : item.descriptionEn || item.descriptionAr
        ).slice(0, 60)} (${item.unit})`,
      }))}
      onChange={(event) => {
        onItem(event.target.value);
      }}
    />
  );
}
