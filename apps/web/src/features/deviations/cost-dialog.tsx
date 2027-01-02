import type { DeviationCost } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../contracts/command-error';
import { amountText, parseAmount } from '../contracts/money';
import './locale-types';
import { useSaveCost, type CostAddress } from './queries';

const isCurrencyCode = (text: string) => /^[A-Z]{3}$/.test(text);

/** Signed minor units (a saving is negative), or `undefined` for a text that is no amount. */
function signedMinor(text: string, currency: string): number | undefined {
  if (!isCurrencyCode(currency)) return undefined;
  const sign = text.trim().startsWith('-') ? -1 : 1;
  const minor = parseAmount(text.trim().replace(/^-/, ''), currency);
  return minor === null ? undefined : sign * minor;
}

export function CostDialog({
  projectId,
  address,
  cost,
  onClose,
}: {
  readonly projectId: string;
  readonly address: CostAddress;
  readonly cost: DeviationCost | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('deviations');
  const user = useSignedInUser();
  const form = useId();
  const save = useSaveCost(user, projectId, address);
  const [base] = useState(cost);
  const written = (minor: number | null | undefined) =>
    minor === null || minor === undefined || !base ? '' : amountText(minor, base.currency);
  const [currency, setCurrency] = useState<string>(base?.currency ?? 'AED');
  const [impact, setImpact] = useState<string>(written(base?.costImpactMinor));
  const [share, setShare] = useState<string>(written(base?.contractorShareMinor));
  const [notes, setNotes] = useState(base?.notes ?? '');
  const [isTried, setTried] = useState(false);

  const impactMinor = signedMinor(impact, currency);
  const shareMinor = share.trim() === '' ? null : signedMinor(share, currency);
  const amountError = (isBad: boolean) => (isTried && isBad ? t('formError.amount') : undefined);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (impactMinor === undefined || shareMinor === undefined) return;
    const body = {
      currency,
      costImpactMinor: impactMinor,
      contractorShareMinor: shareMinor,
      notes: notes.trim(),
    };
    save.mutate({ cost: base, body }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t(cost ? 'cost.change' : 'cost.record')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        <TextField
          label={t('cost.currency')}
          required
          dir="ltr"
          maxLength={3}
          value={currency}
          error={isTried && !isCurrencyCode(currency) ? t('formError.currency') : undefined}
          onChange={(event) => {
            setCurrency(event.target.value.toUpperCase());
          }}
        />
        <TextField
          label={t('cost.impact')}
          hint={t('cost.saving')}
          required
          dir="ltr"
          inputMode="decimal"
          value={impact}
          error={amountError(impactMinor === undefined)}
          onChange={(event) => {
            setImpact(event.target.value);
          }}
        />
        <TextField
          label={t('cost.share')}
          dir="ltr"
          inputMode="decimal"
          value={share}
          error={amountError(shareMinor === undefined)}
          onChange={(event) => {
            setShare(event.target.value);
          }}
        />
        <TextArea
          label={t('cost.notes')}
          rows={4}
          maxLength={4000}
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
