import { BOQ_CURRENCY, type BoqItem, type BoqItemPrice } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { amountText, parseAmount } from '../contracts/money';
import { useSavePrice } from './boq-queries';
import { FormDialog } from './form-dialog';

/** A rate for measured work; one sum for a lump sum or a provisional sum. */
export function PriceDialog({
  projectId,
  billId,
  item,
  price,
  onClose,
}: {
  readonly projectId: string;
  readonly billId: string;
  readonly item: BoqItem;
  readonly price: BoqItemPrice | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('boq');
  const user = useSignedInUser();
  const save = useSavePrice(user, projectId, billId);
  const isRate = item.kind === 'measured';
  const known = isRate ? price?.rateMinor : price?.lumpSumMinor;
  const [text, setText] = useState(() =>
    known === null || known === undefined ? '' : amountText(known, BOQ_CURRENCY),
  );
  const [isWrong, setWrong] = useState(false);

  const submit = () => {
    const minor = parseAmount(text, BOQ_CURRENCY);
    setWrong(minor === null);
    if (minor === null) return;
    save.mutate(
      {
        itemId: item.id,
        body: isRate
          ? { currency: BOQ_CURRENCY, rateMinor: minor }
          : { currency: BOQ_CURRENCY, lumpSumMinor: minor },
        ...(price ? { ifMatch: price.rowVersion } : {}),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <FormDialog
      title={t('price.title', { item: item.itemNo })}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={submit}
    >
      <TextField
        label={t(isRate ? 'price.rate' : 'price.sum', { unit: item.unit })}
        required
        inputMode="decimal"
        dir="ltr"
        value={text}
        error={isWrong ? t('price.bad') : undefined}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </FormDialog>
  );
}
