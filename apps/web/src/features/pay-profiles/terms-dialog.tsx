import { PAY_ALLOWANCE_KINDS, type PayPerson } from '@pm/contracts';
import { useEffect, useId, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { currentMonth } from '../pay-runs/month';
import { initialValues, toTerms, type FormField, type FormValues } from './form-values';
import { useSavePayProfile } from './queries';

/** ISO weekdays, Monday first. */
const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;

/** New terms for one worker. What was typed stays beside the server's refusal. */
export function TermsDialog({
  person,
  onClose,
}: {
  readonly person: PayPerson;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('pay-profiles');
  const form = useId();
  const save = useSavePayProfile();
  const [opened] = useState(() => initialValues(person, currentMonth()));
  const [values, setValues] = useState(opened);
  const [invalid, setInvalid] = useState<ReadonlySet<FormField>>(new Set());
  const isTyped = values !== opened;

  useEffect(() => {
    if (!isTyped) return;
    const hold = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', hold);
    return () => {
      window.removeEventListener('beforeunload', hold);
    };
  }, [isTyped]);

  const set = (changes: Partial<FormValues>) => {
    setValues((current) => ({ ...current, ...changes }));
  };
  const text = (field: Exclude<keyof FormValues, 'allowances' | 'shiftWorker'>) => ({
    label: t(`form.${field}`),
    value: values[field],
    error: invalid.has(field) ? t(`invalid.${field}`) : undefined,
    onChange: (event: { target: { value: string } }) => {
      set({ [field]: event.target.value });
    },
  });

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('form.title', { name: person.fullName })}
      description={t('form.description')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('form.cancel')}
          </Button>
          <Button type="submit" form={form} disabled={save.isPending}>
            {t('form.save')}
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
          const result = toTerms(values, person.profile?.revision ?? null);
          setInvalid(result.invalid ?? new Set());
          if (result.terms !== null) {
            save.mutate({ workerId: person.workerId, terms: result.terms }, { onSuccess: onClose });
          }
        }}
      >
        <TextField type="month" required {...text('effectiveMonth')} />
        <TextField inputMode="decimal" required dir="ltr" {...text('basic')} />
        {PAY_ALLOWANCE_KINDS.map((kind) => (
          <TextField
            key={kind}
            inputMode="decimal"
            dir="ltr"
            label={t(`allowance.${kind}`)}
            value={values.allowances[kind]}
            error={invalid.has(kind) ? t('invalid.amount') : undefined}
            onChange={(event) => {
              set({ allowances: { ...values.allowances, [kind]: event.target.value } });
            }}
          />
        ))}
        <TextField type="date" required {...text('startDate')} />
        <TextField type="date" {...text('endDate')} />
        <TextField inputMode="decimal" required dir="ltr" {...text('dailyHours')} />
        <Select
          {...text('restDay')}
          options={WEEKDAYS.map((day) => ({ value: day, label: t(`weekday.${day}`) }))}
        />
        <TextField inputMode="numeric" required dir="ltr" {...text('breakMinutes')} />
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={values.shiftWorker}
            onChange={(event) => {
              set({ shiftWorker: event.target.checked });
            }}
          />
          {t('form.shiftWorker')}
        </label>
        {save.isError && <ErrorState title={t('saveFailed')} error={save.error} headingLevel={3} />}
      </form>
    </Dialog>
  );
}
