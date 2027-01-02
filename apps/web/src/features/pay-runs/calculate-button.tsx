import { useId, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextField } from '../../components/ui';
import { usePayRunCalculation } from './queries';

/** Opens the calculation of a month. `rowVersion` is the run the figures replace, if there is one. */
export function CalculateButton({
  month,
  rowVersion,
}: {
  readonly month: string;
  readonly rowVersion: number | null;
}) {
  const { t } = useTranslation('pay-runs');
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Button
        className="self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t(rowVersion === null ? 'calculate.open' : 'calculate.again')}
      </Button>
      {isOpen && (
        <CalculateDialog
          month={month}
          rowVersion={rowVersion}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function CalculateDialog({
  month,
  rowVersion,
  onClose,
}: {
  readonly month: string;
  readonly rowVersion: number | null;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('pay-runs');
  const form = useId();
  const calculation = usePayRunCalculation(month);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [isWrong, setWrong] = useState(false);
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('calculate.title')}
      description={t('calculate.description')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('calculate.cancel')}
          </Button>
          <Button type="submit" form={form} disabled={calculation.isPending}>
            {t('calculate.confirm')}
          </Button>
        </>
      )}
    >
      <form
        id={form}
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          const isNone = from === '' && to === '';
          const isWhole = from !== '' && to !== '' && from <= to;
          setWrong(!isNone && !isWhole);
          if (!isNone && !isWhole) return;
          calculation.mutate(
            { ramadan: isNone ? [] : [{ from, to }], expectedRowVersion: rowVersion },
            { onSuccess: onClose },
          );
        }}
      >
        <TextField
          type="date"
          label={t('calculate.from')}
          value={from}
          error={isWrong ? t('calculate.dates') : undefined}
          onChange={(event) => {
            setFrom(event.target.value);
          }}
        />
        <TextField
          type="date"
          label={t('calculate.to')}
          value={to}
          onChange={(event) => {
            setTo(event.target.value);
          }}
        />
        {calculation.isError && (
          <ErrorState title={t('calculateFailed')} error={calculation.error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
