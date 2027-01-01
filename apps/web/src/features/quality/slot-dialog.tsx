import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextField } from '../../components/ui';
import { CommandError } from './command-error';
import { atSite } from './names';

/** The start and the end of an inspection, on the site's clock. It may run past midnight. */
export function SlotDialog({
  title,
  submitLabel,
  isBusy,
  error,
  hold,
  onClose,
  onSave,
}: {
  readonly title: string;
  readonly submitLabel: string;
  readonly isBusy: boolean;
  readonly error: unknown;
  /** Why it may not be sent yet; said when the person tries. */
  readonly hold?: string | undefined;
  readonly onClose: () => void;
  readonly onSave: (slot: { startsAt: string; endsAt: string }) => void;
}) {
  const { t } = useTranslation('quality');
  const form = useId();
  const [day, setDay] = useState('');
  // The day of the start, until the person says otherwise.
  const [chosenEndDay, setEndDay] = useState<string>();
  const endDay = chosenEndDay ?? day;
  const [isTried, setTried] = useState(false);
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('10:00');
  const [problem, setProblem] = useState<string>();

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (hold !== undefined) return;
    if (day === '' || endDay === '' || from === '' || to === '') {
      setProblem(t('inspection.slotMissing'));
      return;
    }
    const slot = { startsAt: atSite(day, from), endsAt: atSite(endDay, to) };
    if (slot.endsAt <= slot.startsAt || slot.startsAt <= new Date().toISOString()) {
      setProblem(t('inspection.slotPast'));
      return;
    }
    onSave(slot);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={title}
      description={t('inspection.siteClock')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('inspection.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {submitLabel}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <TextField
          label={t('inspection.day')}
          type="date"
          value={day}
          error={problem}
          onChange={(event) => {
            setDay(event.target.value);
          }}
        />
        <TextField
          label={t('inspection.endDay')}
          type="date"
          value={endDay}
          onChange={(event) => {
            setEndDay(event.target.value);
          }}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={t('inspection.from')}
            type="time"
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
            }}
          />
          <TextField
            label={t('inspection.to')}
            type="time"
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
            }}
          />
        </div>
      </form>
      {isTried && hold !== undefined && (
        <p role="alert" className="font-medium text-attention">
          {hold}
        </p>
      )}
      <CommandError error={error} />
    </Dialog>
  );
}
