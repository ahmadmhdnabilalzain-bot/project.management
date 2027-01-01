import { useNavigate, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  DataTable,
  ErrorState,
  PageHeader,
  TextField,
  type DataTableColumn,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useCompanyName } from './company-name';
import { dayRows, dubaiDate, periodOf, reached, type DayRow, type Measure } from './days';
import { EntryForm } from './entry-form';
import { SITE_PERMISSIONS } from './permissions';
import { useCompanies, useMonthWeather } from './queries';
import { limitsOf, readWeatherView, type WeatherView } from './weather-view';

/** The weather of each day of a month, and the days that reached the reader's limits. */
export function WeatherPage() {
  const { t } = useTranslation('site');
  useDocumentTitle(t('weather.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const navigate = useNavigate();
  const can = useCan();
  const view = readWeatherView(useSearch({ strict: false }));
  const today = dubaiDate(new Date());
  const month = view.month ?? today.slice(0, 7);
  const period = periodOf(month);
  const weather = useMonthWeather(user, projectId, period);
  const companies = useCompanies(user, projectId);
  const limits = limitsOf(view);
  const rows = weather.data
    ? dayRows(period, today, weather.data.readings, weather.data.entries)
    : [];
  const crossed = new Set(
    rows.filter((row) => reached(row, limits).length > 0).map((row) => row.date),
  );
  const silent = rows.filter((row) => row.source === undefined).length;
  const format = useFormatters();

  const apply = (next: Record<string, unknown>) => {
    void navigate({ to: '.', search: readWeatherView({ ...view, ...next }), replace: true });
  };

  return (
    <>
      <PageHeader title={t('weather.title')} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <TextField
          type="month"
          label={t('weather.month')}
          value={month}
          max={today.slice(0, 7)}
          onChange={(event) => {
            apply({ month: event.target.value });
          }}
        />
        <LimitFields view={view} onChange={apply} />
      </div>
      <p className="mb-4 text-sm text-text-muted">{t('weather.limitsHint')}</p>
      {weather.error && (
        <ErrorState
          title={t('weather.errorTitle')}
          error={weather.error}
          onRetry={() => void weather.refetch()}
          className="mb-4"
        />
      )}
      {weather.data && (
        <dl className="mb-4 flex flex-wrap gap-x-10 gap-y-2">
          <Figure label={t('weather.crossed')} value={format.number(crossed.size)} />
          <Figure label={t('weather.silent')} value={format.number(silent)} />
        </dl>
      )}
      {!weather.error && (
        <Days
          rows={rows}
          isLoading={weather.isPending}
          limits={limits}
          companies={companies.data}
        />
      )}
      {can(SITE_PERMISSIONS.record) && weather.data && (
        <EntryForm
          // Another month starts again, or a cached one would keep a date of the month left behind.
          key={month}
          projectId={projectId}
          organisationId={user.organisationId}
          entries={weather.data.entries}
          period={period}
          today={today}
        />
      )}
    </>
  );
}

function Figure({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-2xl">{value}</dd>
    </div>
  );
}

function LimitFields({
  view,
  onChange,
}: {
  readonly view: WeatherView;
  readonly onChange: (next: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation('site');
  const field = (name: 'heat' | 'wind' | 'rain') => (
    <TextField
      type="number"
      min={0}
      inputMode="decimal"
      label={t(`weather.${name}`)}
      className="w-36"
      value={view[name] ?? ''}
      onChange={(event) => {
        onChange({ [name]: event.target.value === '' ? undefined : event.target.value });
      }}
    />
  );
  return (
    <div role="group" aria-label={t('weather.limits')} className="flex flex-wrap items-end gap-3">
      {field('heat')}
      {field('wind')}
      {field('rain')}
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5 accent-accent"
          checked={view.dust === true}
          onChange={(event) => {
            onChange({ dust: event.target.checked ? true : undefined });
          }}
        />
        {t('weather.dust')}
      </label>
    </div>
  );
}

function Days({
  rows,
  isLoading,
  limits,
  companies,
}: {
  readonly rows: readonly DayRow[];
  readonly isLoading: boolean;
  readonly limits: ReturnType<typeof limitsOf>;
  readonly companies: Parameters<typeof useCompanyName>[0];
}) {
  const { t } = useTranslation('site');
  const format = useFormatters();
  const company = useCompanyName(companies);
  const value = (key: 'celsius' | 'percent' | 'kmh' | 'mm', n: number | null) =>
    n === null ? '—' : t(`weather.${key}`, { value: format.number(n) });
  // The word says it, not only the colour.
  const marked = (row: DayRow, measure: Measure, text: string) => (
    <span className="flex flex-col items-start whitespace-nowrap">
      {text}
      {reached(row, limits).includes(measure) && <Badge tone="danger">{t('weather.limit')}</Badge>}
    </span>
  );
  const temperature = (row: DayRow) => {
    const { temperatureMinC: min, temperatureMaxC: max } = row;
    return min !== null && max !== null && min !== max
      ? t('weather.range', { min: format.number(min), max: format.number(max) })
      : value('celsius', max ?? min);
  };
  const source = (row: DayRow) =>
    row.source === undefined ? (
      <span className="text-text-muted">{t('weather.none')}</span>
    ) : row.source === 'station' ? (
      t('weather.station')
    ) : (
      <bdi>{t('weather.typed', { company: company(row.source.typedBy) })}</bdi>
    );
  const conditions = (row: DayRow) =>
    row.source === undefined
      ? '—'
      : marked(
          row,
          'dust',
          row.events.map((event) => t(`event.${event}`)).join('، ') || t('weather.fair'),
        );
  // On a tablet the conditions and the source stand under their day: a month stays a line a day.
  const columns: readonly DataTableColumn<DayRow>[] = [
    {
      key: 'date',
      header: t('weather.column.date'),
      cell: (row) => (
        <>
          <span className="whitespace-nowrap">{format.date(new Date(row.date))}</span>
          <span className="block text-xs text-text-muted lg:hidden">
            {source(row)}
            {row.events.length > 0 && <span className="block">{conditions(row)}</span>}
          </span>
        </>
      ),
    },
    {
      key: 'temperature',
      header: t('weather.column.temperature'),
      cell: (row) => marked(row, 'heat', temperature(row)),
    },
    {
      key: 'humidity',
      header: t('weather.column.humidity'),
      className: 'max-lg:hidden',
      cell: (row) => value('percent', row.humidityMaxPct),
    },
    {
      key: 'wind',
      header: t('weather.column.wind'),
      cell: (row) => marked(row, 'wind', value('kmh', row.windMaxKmh)),
    },
    {
      key: 'rain',
      header: t('weather.column.rain'),
      cell: (row) => marked(row, 'rain', value('mm', row.rainMm)),
    },
    {
      key: 'conditions',
      header: t('weather.column.conditions'),
      className: 'max-lg:hidden',
      cell: conditions,
    },
    {
      key: 'source',
      header: t('weather.column.source'),
      className: 'max-lg:hidden',
      cell: source,
    },
  ];
  return (
    <DataTable
      caption={t('weather.caption')}
      isCaptionHidden
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      isLoading={isLoading}
    />
  );
}
