import {
  PROBLEM_CODES,
  WEATHER_EVENTS,
  type PutWeatherEntryRequest,
  type WeatherEntryResponse,
  type WeatherEvent,
} from '@pm/contracts';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Card, ErrorState, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import type { Period } from './days';
import { useRecordWeather } from './queries';

const MEASURES = [
  ['temperatureMinC', 'min'],
  ['temperatureMaxC', 'max'],
  ['humidityMaxPct', 'humidity'],
  ['windMaxKmh', 'wind'],
  ['rainMm', 'rain'],
] as const;
type Measure = (typeof MEASURES)[number][0];

interface Values {
  readonly measures: Readonly<Record<Measure, string>>;
  readonly events: readonly WeatherEvent[];
  readonly reason: string;
}

const blank: Values = {
  measures: {
    temperatureMinC: '',
    temperatureMaxC: '',
    humidityMaxPct: '',
    windMaxKmh: '',
    rainMm: '',
  },
  events: [],
  reason: '',
};

const valuesOf = (entry: WeatherEntryResponse): Values => ({
  measures: Object.fromEntries(
    MEASURES.map(([key]) => [key, entry[key]?.toString() ?? '']),
  ) as Values['measures'],
  events: entry.events,
  reason: entry.reason,
});

type Errors = Partial<Record<'reason' | 'values' | Measure, string>>;

/** A day's weather typed by the caller's company. A day already recorded is corrected. */
export function EntryForm({
  projectId,
  organisationId,
  entries,
  period,
  today,
}: {
  readonly projectId: string;
  readonly organisationId: string | null;
  readonly entries: readonly WeatherEntryResponse[];
  readonly period: Period;
  readonly today: string;
}) {
  const [date, setDate] = useState(period.to < today ? period.to : today);
  const own = entries.find(
    (entry) => entry.date === date && entry.organisationId === organisationId && !entry.superseded,
  );
  // A day of another month is not loaded, so what it holds is not known here.
  const known = date >= period.from && date <= period.to;
  return (
    <DayForm
      // Another day is another form; a new version of the same day is not, so typing is kept.
      key={date}
      projectId={projectId}
      date={date}
      onDate={setDate}
      own={own}
      period={period}
      today={known ? today : period.to}
    />
  );
}

function DayForm({
  projectId,
  date,
  onDate,
  own,
  period,
  today,
}: {
  readonly projectId: string;
  readonly date: string;
  readonly onDate: (date: string) => void;
  readonly own: WeatherEntryResponse | undefined;
  readonly period: Period;
  readonly today: string;
}) {
  const { t } = useTranslation('site');
  const user = useSignedInUser();
  const save = useRecordWeather(user, projectId);
  const [values, setValues] = useState<Values>(() => (own ? valuesOf(own) : blank));
  // The version on screen when typing began: a save says which it was made on.
  const [seen, setSeen] = useState(own?.rowVersion);
  const [errors, setErrors] = useState<Errors>({});
  const failure = save.error instanceof ApiError ? save.error : undefined;
  const isBehind = failure?.code === PROBLEM_CODES.staleVersion;
  const isForbidden = failure?.status === 403;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found: Errors = {};
    const numbers = Object.fromEntries(
      MEASURES.map(([key]) => {
        const text = values.measures[key].trim();
        const number = text === '' ? null : Number(text);
        if (number !== null && !Number.isFinite(number)) found[key] = t('entry.number');
        return [key, number];
      }),
    ) as Record<Measure, number | null>;
    const { temperatureMinC: min, temperatureMaxC: max } = numbers;
    if (min !== null && max !== null && min > max) found.temperatureMinC = t('entry.order');
    if (values.events.length === 0 && Object.values(numbers).every((n) => n === null)) {
      found.values = t('entry.valueNeeded');
    }
    if (values.reason.trim() === '') found.reason = t('entry.reasonNeeded');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body: PutWeatherEntryRequest = {
      ...numbers,
      events: [...values.events],
      reason: values.reason.trim(),
    };
    // After a refusal the person has seen that it changed, so the next save is on what is shown.
    const rowVersion = isBehind ? own?.rowVersion : seen;
    setSeen(rowVersion);
    save.mutate(
      { date, body, rowVersion },
      {
        onSuccess: () => {
          setSeen((current) => (current === undefined ? 1 : current + 1));
        },
      },
    );
  };

  return (
    <Card title={t('entry.title')} className="mt-6">
      <form noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-3">
        {own && <p className="text-sm text-text-muted">{t('entry.correct')}</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <TextField
            type="date"
            label={t('entry.date')}
            value={date}
            min={period.from}
            max={today}
            onChange={(event) => {
              if (event.target.value !== '') onDate(event.target.value);
            }}
          />
          {MEASURES.map(([key, label]) => (
            <TextField
              key={key}
              type="number"
              step="0.1"
              inputMode="decimal"
              label={t(`entry.${label}`)}
              value={values.measures[key]}
              error={errors[key]}
              onChange={(event) => {
                setValues({
                  ...values,
                  measures: { ...values.measures, [key]: event.target.value },
                });
              }}
            />
          ))}
        </div>
        <fieldset className="flex flex-wrap gap-x-6">
          <legend className="text-sm font-medium">{t('entry.conditions')}</legend>
          {WEATHER_EVENTS.map((name) => (
            <label key={name} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-5 accent-accent"
                checked={values.events.includes(name)}
                onChange={(event) => {
                  setValues({
                    ...values,
                    events: event.target.checked
                      ? [...values.events, name]
                      : values.events.filter((one) => one !== name),
                  });
                }}
              />
              {t(`event.${name}`)}
            </label>
          ))}
        </fieldset>
        {errors.values && (
          <p role="alert" className="text-sm text-critical">
            {errors.values}
          </p>
        )}
        <TextArea
          label={t('entry.reason')}
          required
          maxLength={500}
          value={values.reason}
          error={errors.reason}
          onChange={(event) => {
            setValues({ ...values, reason: event.target.value });
          }}
        />
        {isBehind && (
          <p role="alert" className="text-sm text-critical">
            {t('entry.changed')}
          </p>
        )}
        {save.error && !isBehind && (
          <ErrorState
            title={t('entry.failed')}
            description={isForbidden ? t('entry.forbidden') : ''}
            error={save.error}
            headingLevel={3}
          />
        )}
        <div className="flex items-center gap-3">
          <Button type="submit" isLoading={save.isPending}>
            {t('entry.save')}
          </Button>
          <p role="status">{save.isSuccess ? t('entry.saved') : ''}</p>
        </div>
      </form>
    </Card>
  );
}
