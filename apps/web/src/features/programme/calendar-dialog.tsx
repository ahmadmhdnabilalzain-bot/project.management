import type { Programme, ProgrammeCalendar } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useChangeProgramme } from './queries';

/** ISO weekdays, Monday first; 4 January 2027 is a Monday. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const weekdayDate = (day: number) => new Date(Date.UTC(2027, 0, 3 + day));

const blank = (): ProgrammeCalendar => ({
  id: crypto.randomUUID(),
  name: '',
  weekdaysOff: [6, 7],
  holidays: [],
  extraWorkingDays: [],
  hoursPerDay: 8,
});

/** Working days of the programme: the week off and the holidays. */
export function CalendarDialog({
  programme,
  onClose,
}: {
  readonly programme: Programme;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const user = useSignedInUser();
  const form = useId();
  const save = useChangeProgramme(user, programme.projectId);
  const [version] = useState(programme.rowVersion);
  const [draft, setDraft] = useState<ProgrammeCalendar>(() => programme.calendars[0] ?? blank());
  const [holiday, setHoliday] = useState('');
  const [isChecked, setChecked] = useState(false);
  const hasNoName = draft.name.trim() === '';
  const hasNoWorkingDay = draft.weekdaysOff.length >= WEEKDAYS.length;
  const isNew = !programme.calendars.some((calendar) => calendar.id === draft.id);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setChecked(true);
    if (hasNoName || hasNoWorkingDay) return;
    save.mutate(
      { version, change: { upsertCalendars: [{ ...draft, name: draft.name.trim() }] } },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('calendar.title')}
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
      <form id={form} noValidate onSubmit={submit} className="grid gap-4">
        {save.error && (
          <ErrorState
            title={t('saveFailed')}
            description={t('saveFailedBody')}
            error={save.error}
            headingLevel={3}
          />
        )}
        <Select
          label={t('calendar.which')}
          options={[
            ...programme.calendars.map((c) => ({ value: c.id, label: c.name })),
            { value: isNew ? draft.id : '', label: t('calendar.new') },
          ]}
          value={draft.id}
          onChange={(event) => {
            setDraft(programme.calendars.find((c) => c.id === event.target.value) ?? blank());
          }}
        />
        <TextField
          label={t('calendar.name')}
          required
          value={draft.name}
          error={isChecked && hasNoName ? t('invalid.required') : undefined}
          onChange={(event) => {
            setDraft({ ...draft, name: event.target.value });
          }}
        />
        <fieldset>
          <legend className="mb-1 font-medium">{t('calendar.weekdaysOff')}</legend>
          <div className="flex flex-wrap gap-x-4">
            {WEEKDAYS.map((day) => (
              <label key={day} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={draft.weekdaysOff.includes(day)}
                  onChange={(event) => {
                    const others = draft.weekdaysOff.filter((one) => one !== day);
                    setDraft({
                      ...draft,
                      weekdaysOff: event.target.checked ? [...others, day] : others,
                    });
                  }}
                />
                {format.dateParts(weekdayDate(day), { weekday: 'long' })}
              </label>
            ))}
          </div>
          {isChecked && hasNoWorkingDay && (
            <p role="alert" className="mt-1 text-sm text-critical">
              {t('calendar.noWorkingDay')}
            </p>
          )}
        </fieldset>
        <fieldset>
          <legend className="mb-1 font-medium">{t('calendar.holidays')}</legend>
          <ul className="mb-2">
            {[...draft.holidays].sort().map((date) => (
              <li key={date} className="flex min-h-11 items-center justify-between gap-3">
                <span>{format.date(new Date(date))}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setDraft({ ...draft, holidays: draft.holidays.filter((d) => d !== date) });
                  }}
                >
                  {t('calendar.removeHoliday', { date: format.date(new Date(date)) })}
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-3">
            <TextField
              type="date"
              label={t('calendar.holiday')}
              value={holiday}
              onChange={(event) => {
                setHoliday(event.target.value);
              }}
            />
            <Button
              variant="secondary"
              onClick={() => {
                if (holiday === '' || draft.holidays.includes(holiday)) return;
                setDraft({ ...draft, holidays: [...draft.holidays, holiday] });
                setHoliday('');
              }}
            >
              {t('calendar.addHoliday')}
            </Button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
