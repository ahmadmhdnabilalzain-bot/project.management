import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextField } from '../../components/ui';
import { CommandError } from './command-error';
import { atSite } from './names';

/** A day and the hours of an inspection, on the site's clock. */
export function SlotDialog({
  title,
  submitLabel,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly title: string;
  readonly submitLabel: string;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (slot: { startsAt: string; endsAt: string }) => void;
}) {
  const { t } = useTranslation('quality');
  const form = useId();
  const [day, setDay] = useState('');
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('10:00');
  const [problem, setProblem] = useState<string>();

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    if (day === '' || from === '' || to === '') {
      setProblem(t('inspection.slotMissing'));
      return;
    }
    const slot = { startsAt: atSite(day, from), endsAt: atSite(day, to) };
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
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('inspection.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {submitLabel}
          </Button>
        </>
      }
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
      <CommandError error={error} />
    </Dialog>
  );
}
