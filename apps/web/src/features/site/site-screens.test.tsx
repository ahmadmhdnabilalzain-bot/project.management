import {
  putWeatherEntryRequestSchema,
  putWeatherEntryRoute,
  siteCompanyListSchema,
  siteSettingsSchema,
  updateSiteSettingsRequestSchema,
  updateSiteSettingsRoute,
  weatherEntrySchema,
  weatherObservationSchema,
  type RouteContract,
} from '@pm/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import arabic from '../../locales/ar/site.json';
import english from '../../locales/en/site.json';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { COMPANIES, entry, fakeSite, reading, settings, type FakeSite } from '../../test/fake-site';
import { renderApp } from '../../test/render-app';
import { dayRows, periodOf, reached } from './days';

const BASE = `/projects/${TEST_PROJECT.projectId}/site`;
const WEATHER = `${BASE}/weather?month=2026-07`;
const PERMISSIONS = ['dsr:view', 'dsr:edit', 'project:edit_site_settings'];

async function open(
  path: string,
  server: FakeSite = {},
  {
    permissions = PERMISSIONS,
    language = 'en',
  }: { readonly permissions?: readonly string[]; readonly language?: 'en' | 'ar' } = {},
) {
  const fake = fakeSite(server);
  const app = await renderApp({ path, permissions, language, apiClient: fake.client });
  const sent = (route: RouteContract) =>
    fake.call.mock.calls
      .filter(([called]) => called.operationId === route.operationId)
      .map(([, options]) => options);
  return { ...app, sent };
}

/** A day's row, found by the text of its first cell: a month of rows is slow to name by role. */
const row = async (date: string, table = 'Weather by day') => {
  const cell = await within(await screen.findByRole('table', { name: table })).findAllByText(date);
  const found = cell[0]?.closest('tr');
  if (!found) throw new Error(`No row for ${date}.`);
  return found;
};

describe('the fake server', () => {
  it('answers_as_the_contracts_say', () => {
    expect(() => siteSettingsSchema.parse(settings())).not.toThrow();
    expect(() => siteCompanyListSchema.parse({ items: COMPANIES })).not.toThrow();
    expect(() => weatherEntrySchema.parse(entry())).not.toThrow();
    expect(() => weatherObservationSchema.parse(reading())).not.toThrow();
  });
});

describe('the days of a month', () => {
  const period = periodOf('2026-07');

  it('keeps_station_and_typed_weather_apart_and_names_a_silent_day', () => {
    const rows = dayRows(
      period,
      '2026-07-03',
      // 21:00 UTC is already the next day in Dubai.
      [reading(), reading({ observedAt: '2026-07-01T21:00:00.000Z', temperatureC: 29 })],
      [entry()],
    );

    expect(rows.map((one) => [one.date, one.source && typeof one.source])).toEqual([
      ['2026-07-03', undefined],
      ['2026-07-02', 'string'],
      ['2026-07-02', 'object'],
      ['2026-07-01', 'string'],
    ]);
  });

  it('marks_only_what_was_measured_and_reached', () => {
    const [day] = dayRows(periodOf('2026-07'), '2026-07-02', [], [entry()]);
    if (!day) throw new Error('A day is expected.');

    expect(reached(day, { heat: 46, wind: 45, rain: 1, dust: true })).toEqual(['heat', 'dust']);
    expect(reached(day, {})).toEqual([]);
  });
});

describe('the weather screen', () => {
  it('shows_each_day_and_marks_what_reached_the_readers_limits', async () => {
    await open(`${WEATHER}&heat=45&dust=true`, { entries: [entry()], readings: [reading()] });

    const typed = await row('2 Jul 2026');
    expect(typed).toHaveTextContent('Typed by Gulf Build');
    expect(typed).toHaveTextContent('31 to 46 °C');
    // Cells by their column: date, temperature, humidity, wind, rain, conditions, source.
    const marks = [...typed.querySelectorAll('td')]
      .slice(1)
      .map((cell) => cell.textContent.includes('Limit reached'));
    expect(marks).toEqual([true, false, false, false, true, false]);
    const station = await row('1 Jul 2026');
    expect(station).toHaveTextContent('Station reading');
    expect(within(station).queryByText('Limit reached')).not.toBeInTheDocument();
    expect(await row('31 Jul 2026')).toHaveTextContent('No record');
  });

  it('moves_the_typed_day_with_the_month_also_back_to_one_already_read', async () => {
    await open(WEATHER);
    const day = () => screen.getByLabelText<HTMLInputElement>(/^Day/);
    const show = (month: string) => {
      fireEvent.change(screen.getByLabelText(/^Month/), { target: { value: month } });
    };
    await row('2 Jul 2026');
    expect(day().value).toBe('2026-07-31');
    show('2026-06');
    await waitFor(() => {
      expect(day().value).toBe('2026-06-30');
    });

    show('2026-07');

    await waitFor(() => {
      expect(day().value).toBe('2026-07-31');
    });
  });

  it('marks_nothing_until_the_reader_sets_a_limit', async () => {
    const user = userEvent.setup();
    await open(WEATHER, { entries: [entry()] });
    await row('2 Jul 2026');
    expect(screen.queryByText('Limit reached')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Wind from (km/h)'), '40');

    expect(await screen.findByText('Limit reached')).toBeInTheDocument();
  });

  it('corrects_the_companys_own_day_on_the_version_read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(WEATHER, { entries: [entry({ date: '2026-07-31' })] });
    const max = await screen.findByLabelText('Highest temperature (°C)');
    expect(max).toHaveValue(46);

    await user.clear(max);
    await user.type(max, '44');
    await user.click(screen.getByRole('button', { name: 'Save the day' }));

    await waitFor(() => {
      expect(sent(putWeatherEntryRoute)).toHaveLength(1);
    });
    const [options] = sent(putWeatherEntryRoute);
    expect(options).toMatchObject({ params: { date: '2026-07-31' }, ifMatch: 2 });
    expect(putWeatherEntryRequestSchema.parse(options?.body).temperatureMaxC).toBe(44);
  });

  it('asks_for_the_reason_and_a_measure_before_sending', async () => {
    const user = userEvent.setup();
    const { sent } = await open(WEATHER);
    await user.click(await screen.findByRole('button', { name: 'Save the day' }));

    expect(screen.getByText('Give the reason')).toBeInTheDocument();
    expect(screen.getByText('Enter at least one measure or condition')).toBeInTheDocument();
    expect(sent(putWeatherEntryRoute)).toEqual([]);
  });

  it('says_why_a_company_that_does_not_report_is_refused', async () => {
    const user = userEvent.setup();
    await open(WEATHER, {
      failOnce: { putWeatherEntry: [refusal(403, 'FORBIDDEN', 'putWeatherEntry')] },
    });
    await user.type(await screen.findByLabelText('Highest temperature (°C)'), '40');
    await user.type(screen.getByLabelText(/^Why it is typed/), 'No station here');
    await user.click(screen.getByRole('button', { name: 'Save the day' }));

    expect(
      await screen.findByText(/Only a company that reports for this project/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^Why it is typed/)).toHaveValue('No station here');
  });

  it('offers_no_form_to_a_reader', async () => {
    await open(WEATHER, {}, { permissions: ['dsr:view'] });
    await row('1 Jul 2026');

    expect(screen.queryByRole('button', { name: 'Save the day' })).not.toBeInTheDocument();
  });

  it('reads_in_arabic', async () => {
    await open(WEATHER, { entries: [entry()] }, { language: 'ar' });

    const table = await screen.findByRole('table', { name: 'الطقس يوماً بيوم' });
    await waitFor(() => {
      expect(table).toHaveTextContent('أدخلته الخليج للبناء');
    });
    expect(document.body.textContent).not.toMatch(/weather\.|sandstorm/);
  });
});

describe('the settings screen', () => {
  const edit = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Change the settings' }));
  };

  it('reads_the_times_and_who_reports', async () => {
    await open(`${BASE}/settings`, {}, { permissions: ['dsr:view'] });

    expect(await screen.findByText('18:00')).toBeInTheDocument();
    expect(screen.getByText('The main contractor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change the settings' })).not.toBeInTheDocument();
  });

  it('offers_no_change_to_a_company_that_may_not_make_it', async () => {
    await open(`${BASE}/settings`, { settings: settings({ mayChange: false }) });

    expect(await screen.findByText('18:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change the settings' })).not.toBeInTheDocument();
  });

  it.each([
    ['en', english.settings.severalContractors],
    ['ar', arabic.settings.severalContractors],
  ] as const)('says_why_a_contractor_may_not_change_them_in_%s', async (language, words) => {
    await open(
      `${BASE}/settings`,
      {
        settings: settings({ mayChange: false, severalMainContractors: true }),
      },
      { language },
    );

    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it('gives_no_reason_to_a_company_that_may_change_them_beside_other_contractors', async () => {
    await open(`${BASE}/settings`, {
      settings: settings({ mayChange: true, severalMainContractors: true }),
    });

    expect(await screen.findByRole('button', { name: 'Change the settings' })).toBeInTheDocument();
    expect(screen.queryByText(english.settings.severalContractors)).not.toBeInTheDocument();
  });

  it('sends_only_what_was_changed_on_the_version_read', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${BASE}/settings`);
    await edit(user);
    await user.click(screen.getByLabelText('Cool Air MEP'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(sent(updateSiteSettingsRoute)).toHaveLength(1);
    });
    const [options] = sent(updateSiteSettingsRoute);
    expect(options?.ifMatch).toBe(1);
    expect(updateSiteSettingsRequestSchema.parse(options?.body)).toEqual({
      requiredReporterOrgIds: [COMPANIES[1]?.organisationId],
    });
  });

  it('says_the_rule_beside_the_field_that_breaks_it', async () => {
    const user = userEvent.setup();
    const { sent } = await open(`${BASE}/settings`);
    await edit(user);
    const review = screen.getByLabelText('Working days to review');
    await user.clear(review);
    await user.type(review, '5');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(screen.getByText('Cannot be before review is due')).toBeInTheDocument();
    expect(sent(updateSiteSettingsRoute)).toEqual([]);
  });

  it('keeps_both_changes_when_another_saved_first', async () => {
    const user = userEvent.setup();
    const server: FakeSite = {
      failOnce: {
        updateSiteSettings: [refusal(409, 'STALE_VERSION', 'updateSiteSettings')],
      },
    };
    server.onRefusal = () => {
      server.settings = settings({ rowVersion: 2, timeSkewMinutes: 30 });
    };
    const { sent } = await open(`${BASE}/settings`, server);
    await edit(user);
    const buffer = screen.getByLabelText('Margin around the site (m)');
    await user.clear(buffer);
    await user.type(buffer, '250');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/Someone else saved these settings/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Allowed clock difference (minutes)')).toHaveValue(30);
    });
    expect(screen.getByLabelText('Margin around the site (m)')).toHaveValue(250);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(sent(updateSiteSettingsRoute)).toHaveLength(2);
    });
    expect(sent(updateSiteSettingsRoute)[1]).toMatchObject({
      ifMatch: 2,
      body: { geofenceBufferM: 250 },
    });
    expect(Object.keys(sent(updateSiteSettingsRoute)[1]?.body as object)).toEqual([
      'geofenceBufferM',
    ]);
  });
});
