import { readFileSync } from 'node:fs';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  problemDetailsSchema,
  siteSettingsSchema,
  weatherObservationListSchema,
} from '@pm/contracts';
import type { PartyType, Principal, RoleId } from '@pm/policy';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { WeatherIngestService } from '../src/modules/site/weather/weather-ingest.service.js';
import type { WeatherReading } from '../src/modules/site/weather/weather-provider.port.js';
import { WeatherService } from '../src/modules/site/weather/weather.service.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import {
  HASH,
  ORG_A,
  PROJECT_A1,
  PROJECT_A2,
  seedTenantsAndProjects,
  TENANT_A,
  TENANT_B,
  PROJECT_B1,
} from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// Slice M06-1a against a real Postgres as pm_app: the demo story over HTTP (a project manager
// sets the reporting times and reads the week's weather), who may read it, ingest with provider
// corrections, and the table rules.

interface SeededWeather {
  settings: { submit_due_time: string; overdue_alert_time: string };
  station_id: string;
  distance_to_site_m: number;
  observations: {
    day: number;
    site_time: string;
    temperature_c: number;
    humidity_pct: number;
    wind_speed_kmh: number;
    visibility_m: number;
    rain_mm: number;
    events: ('rain' | 'sandstorm' | 'fog' | 'thunderstorm')[];
  }[];
}

const USER = '11111111-1111-4111-8111-111111111111';
const SITE = { latitude: 25.2, longitude: 55.3 };
const P = `/api/v1/projects/${PROJECT_A1}`;
const WEEK = 'from=2026-07-01&to=2026-07-07';

let postgres: MigratedPostgres;
let database: Database;
let app: NestFastifyApplication;
let caller: Principal;

/** The type of each class that spec 01 3.7 does not narrow, as sign-in will set it. */
const TYPE_OF: Partial<Record<PartyType, string>> = {
  developer: 'developer',
  consultant: 'lead_consultant',
  contractor: 'main_contractor',
  subcontractor: 'domestic_subcontractor',
};

const principalWith = (roleId: RoleId, partyType: PartyType, extra = {}): Principal => ({
  tenantId: TENANT_A,
  userId: USER,
  orgId: ORG_A,
  partyType,
  partyTypeId: TYPE_OF[partyType] ?? '',
  assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT_A1 }, ...extra }],
});
const projectManager = principalWith('project_manager', 'contractor');

const reading = (observedAt: string, extra: Partial<WeatherReading> = {}): WeatherReading => ({
  observedAt: new Date(observedAt),
  stationId: 'DXB-01',
  distanceToSiteM: 4_200,
  temperatureC: 41.5,
  humidityPct: 40,
  heatIndex: { celsius: 49.2, formulaVersion: 'demo-1' },
  windSpeedKmh: 18,
  visibilityM: 10_000,
  rainMm: 0,
  events: [],
  rawPayloadHash: HASH.slice('sha256:'.length),
  ...extra,
});

const provider = (readings: WeatherReading[], key = 'demo_synthetic') => ({
  key,
  fetchObservations: () => Promise.resolve(readings),
});

const ingest = (readings: WeatherReading[], projectId = PROJECT_A1, tenantId = TENANT_A) =>
  app
    .get(WeatherIngestService)
    .ingest(provider(readings), { tenantId, projectId, site: SITE, since: new Date(0) });

const get = (url: string) => app.inject({ method: 'GET', url });
const patch = (payload: object, ifMatch?: string) =>
  app.inject({
    method: 'PATCH',
    url: `${P}/site-settings`,
    payload,
    headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
  });
const codeOf = (response: { json: () => unknown }) =>
  problemDetailsSchema.parse(response.json()).code;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Project Manager')`,
    [USER, TENANT_A],
  );
  await postgres.adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'main_contractor', 'user', 'active')`,
    [TENANT_A, PROJECT_A1, ORG_A],
  );
  database = postgres.createAppDatabase(2);

  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({ withScope: database.withScope.bind(database) })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      Object.assign(request, { principal: caller });
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await postgres.stop();
});

describe('demo story: set the reporting times, then read the week', () => {
  beforeAll(() => {
    caller = projectManager;
  });

  it('starts_from_the_defaults_and_saves_a_change_with_its_version', async () => {
    const before = await get(`${P}/site-settings`);
    expect(before.statusCode).toBe(200);
    expect(siteSettingsSchema.parse(before.json())).toMatchObject({
      submitDueTime: '18:00',
      timeZone: 'Asia/Dubai',
      rowVersion: 1,
    });

    const after = await patch(
      { submitDueTime: '17:30', requiredReporterOrgIds: [ORG_A] },
      String(before.headers.etag),
    );
    expect(after.statusCode).toBe(200);
    expect(siteSettingsSchema.parse(after.json())).toMatchObject({
      submitDueTime: '17:30',
      overdueAlertTime: '20:00',
      requiredReporterOrgIds: [ORG_A],
      rowVersion: 2,
    });
    const audit = await postgres.adminPool.query(
      `select 1 from audit_event where action = 'site_settings.update' and record_id = $1`,
      [PROJECT_A1],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('refuses_a_stale_or_missing_version_and_leaves_the_settings', async () => {
    expect((await patch({ lockWorkingDays: 5 })).statusCode).toBe(428);
    const stale = await patch({ lockWorkingDays: 5 }, '"1"');
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'STALE_VERSION']);
    expect((await get(`${P}/site-settings`)).json()).toMatchObject({ lockWorkingDays: 3 });
  });

  it.each([
    [{ overdueAlertTime: '09:00' }, 400, 'VALIDATION_FAILED'],
    [{ lockWorkingDays: 1 }, 400, 'VALIDATION_FAILED'],
    [{ submitDueTime: '25:00' }, 400, 'VALIDATION_FAILED'],
    [{}, 400, 'VALIDATION_FAILED'],
    [{ timeZone: 'Europe/Paris' }, 400, 'VALIDATION_FAILED'],
    [{ weatherStationId: 'AED5000' }, 422, 'MONEY_IN_TEXT'],
    [
      { requiredReporterOrgIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'] },
      422,
      'REFERENCE_INVALID',
    ],
  ])('refuses %j', async (change, status, code) => {
    const response = await patch(change, '"2"');
    expect([response.statusCode, codeOf(response)]).toEqual([status, code]);
  });

  it('reads_the_week_in_site_days_oldest_first', async () => {
    await ingest([
      reading('2026-07-03T08:00:00Z', { events: ['sandstorm'], visibilityM: 300 }),
      reading('2026-07-02T08:00:00Z', { temperatureC: 46.04 }),
      // 20:30 UTC on 30 June is already 1 July on site; the same time on 7 July is the 8th.
      reading('2026-06-30T20:30:00Z'),
      reading('2026-07-07T20:30:00Z'),
    ]);

    const response = await get(`${P}/weather-observations?${WEEK}&limit=2`);
    const first = weatherObservationListSchema.parse(response.json());
    const rest = weatherObservationListSchema.parse(
      (
        await get(`${P}/weather-observations?${WEEK}&limit=2&cursor=${first.nextCursor ?? ''}`)
      ).json(),
    );

    expect([...first.items, ...rest.items].map((item) => item.observedAt)).toEqual([
      '2026-06-30T20:30:00.000Z',
      '2026-07-02T08:00:00.000Z',
      '2026-07-03T08:00:00.000Z',
    ]);
    expect(rest.nextCursor).toBeNull();
    expect(first.items[1]).toMatchObject({ temperatureC: 46, source: 'demo_synthetic' });
    // Nothing arrived for these: shown as missing, not as calm days.
    expect(first.daysWithoutReadings).toEqual([
      '2026-07-04',
      '2026-07-05',
      '2026-07-06',
      '2026-07-07',
    ]);
  });

  it('returns_an_unreported_measure_as_null', async () => {
    await ingest([reading('2026-07-10T08:00:00Z', { rainMm: null, visibilityM: null })]);
    const list = weatherObservationListSchema.parse(
      (await get(`${P}/weather-observations?from=2026-07-10&to=2026-07-10`)).json(),
    );
    expect(list.items).toMatchObject([{ rainMm: null, visibilityM: null, temperatureC: 41.5 }]);
  });

  it('gives_other_modules_the_days_that_crossed_a_threshold', async () => {
    const days = await app
      .get(WeatherService)
      .days(
        { tenantId: TENANT_A, userId: USER, orgId: ORG_A },
        PROJECT_A1,
        { from: '2026-07-01', to: '2026-07-07' },
        { temperatureAtLeastC: 45, events: ['sandstorm'] },
      );
    expect(days.crossed.map((day) => day.date)).toEqual(['2026-07-02', '2026-07-03']);
    expect(days.missing.map((day) => day.date)).toContain('2026-07-04');
  });

  it.each([
    'from=2026-07-07&to=2026-07-01',
    'from=2026-07-01&to=2026-08-15',
    `${WEEK}&limit=501`,
    `${WEEK}&cursor=nonsense`,
    'from=2026-07-01',
  ])('refuses the query %s', async (query) => {
    expect((await get(`${P}/weather-observations?${query}`)).statusCode).toBe(400);
  });
});

describe('demo story from the demo seed', () => {
  const seed = (
    parse(
      readFileSync(
        new URL('../../../docs/design/demo-seed/26-provisional-site-weather.yaml', import.meta.url),
        'utf8',
      ),
    ) as { provisional_site_weather: SeededWeather }
  ).provisional_site_weather;

  /** The seed counts days from the clone day; times are on site (UTC+4, no daylight saving). */
  const cloneDay = Date.parse('2026-03-15T00:00:00Z');
  const siteDay = (offset: number) =>
    new Date(cloneDay + offset * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    caller = projectManager;
    await ingest(
      seed.observations.map((row) =>
        reading(`${siteDay(row.day)}T${row.site_time}:00+04:00`, {
          stationId: seed.station_id,
          distanceToSiteM: seed.distance_to_site_m,
          temperatureC: row.temperature_c,
          humidityPct: row.humidity_pct,
          heatIndex: null,
          windSpeedKmh: row.wind_speed_kmh,
          visibilityM: row.visibility_m,
          rainMm: row.rain_mm,
          events: row.events,
        }),
      ),
    );
  });

  it('sets_the_reporting_times_then_reads_nine_days_and_finds_the_rain_and_the_strong_wind', async () => {
    const current = await get(`${P}/site-settings`);
    const saved = await patch(
      {
        submitDueTime: seed.settings.submit_due_time,
        overdueAlertTime: seed.settings.overdue_alert_time,
      },
      String(current.headers.etag),
    );
    expect(saved.statusCode).toBe(200);

    const period = { from: siteDay(-9), to: siteDay(-1) };
    const inPeriod = seed.observations.filter(({ day }) => day >= -9 && day <= -1);
    const list = weatherObservationListSchema.parse(
      (await get(`${P}/weather-observations?from=${period.from}&to=${period.to}`)).json(),
    );
    expect(inPeriod.length).toBeGreaterThan(0);
    expect(list.items).toHaveLength(inPeriod.length);
    expect(list.daysWithoutReadings).toEqual([]);

    const days = await app
      .get(WeatherService)
      .days({ tenantId: TENANT_A, userId: USER, orgId: ORG_A }, PROJECT_A1, period, {
        windSpeedAtLeastKmh: 50,
        events: ['rain'],
      });
    expect(days.crossed.map((day) => [day.date, day.crossed])).toEqual([
      [siteDay(-8), ['rain']],
      [siteDay(-3), ['windSpeed']],
    ]);
  });
});

describe('a provider correction', () => {
  beforeAll(() => {
    caller = projectManager;
  });

  const at = '2026-08-01T08:00:00Z';
  const day = 'from=2026-08-01&to=2026-08-01';

  it('keeps_the_old_value_readable_and_repeats_change_nothing', async () => {
    expect(await ingest([reading(at, { windSpeedKmh: 62 })])).toEqual({ added: 1, corrected: 0 });
    expect(await ingest([reading(at, { windSpeedKmh: 62.01 })])).toEqual({
      added: 0,
      corrected: 0,
    });
    expect(await ingest([reading(at, { windSpeedKmh: 38 })])).toEqual({ added: 0, corrected: 1 });

    const current = weatherObservationListSchema.parse(
      (await get(`${P}/weather-observations?${day}`)).json(),
    );
    expect(current.items).toMatchObject([{ windSpeedKmh: 38, revision: 2, superseded: false }]);

    const all = weatherObservationListSchema.parse(
      (await get(`${P}/weather-observations?${day}&includeSuperseded=true`)).json(),
    );
    expect(all.items.map((item) => [item.windSpeedKmh, item.superseded]).sort()).toEqual([
      [38, false],
      [62, true],
    ]);
  });

  it('does_not_let_one_stations_correction_supersede_anothers_reading', async () => {
    const instant = '2026-08-03T08:00:00Z';
    await ingest([
      reading(instant, { stationId: 'north', windSpeedKmh: 10 }),
      reading(instant, { stationId: 'south', windSpeedKmh: 20 }),
    ]);
    await ingest([reading(instant, { stationId: 'north', windSpeedKmh: 11 })]);
    const url = `${P}/weather-observations?from=2026-08-03&to=2026-08-03`;
    const { items } = weatherObservationListSchema.parse((await get(url)).json());
    expect(items.map((item) => [item.stationId, item.windSpeedKmh]).sort()).toEqual([
      ['north', 11],
      ['south', 20],
    ]);

    // Both share their instant, so only the id orders the pages: neither is lost or repeated.
    const first = weatherObservationListSchema.parse((await get(`${url}&limit=1`)).json());
    const second = weatherObservationListSchema.parse(
      (await get(`${url}&limit=1&cursor=${String(first.nextCursor)}`)).json(),
    );
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(
      items.map((item) => item.id),
    );
    expect(second.nextCursor).toBeNull();
  });

  it('emits_one_event_per_stored_revision', async () => {
    const events = await postgres.adminPool.query<{ revision: number }>(
      `select (payload->>'revision')::int as revision from outbox_event
       where event_type = 'weather.observed.v1' and payload->>'observed_at' = $1 order by 1`,
      [new Date(at).toISOString()],
    );
    expect(events.rows.map((row) => row.revision)).toEqual([1, 2]);
  });

  it('stores_two_concurrent_fetches_once', async () => {
    const same = [reading('2026-08-02T08:00:00Z')];
    const results = await Promise.all([ingest(same), ingest(same)]);
    expect(results.map((result) => result.added).sort()).toEqual([0, 1]);
  });

  it('cannot_be_overwritten_or_deleted_by_the_runtime_role', async () => {
    for (const statement of [
      sql`update weather_observations set wind_speed_kmh = 0`,
      sql`delete from weather_observations`,
    ]) {
      await expect(
        database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1 }, (tx) =>
          tx.execute(statement),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    }
  });
});

describe('who may read site settings and weather (dsr:view)', () => {
  const urls = [`${P}/site-settings`, `${P}/weather-observations?${WEEK}`];
  const statuses = () => Promise.all(urls.map(async (url) => (await get(url)).statusCode));
  const narrowed = { disciplines: ['GEN'], locationPrefixes: ['/site/b1'] };

  it.each([
    ['developer project director', principalWith('project_director', 'developer')],
    ['developer representative', principalWith('developer_representative', 'developer')],
    ['contractor project manager', projectManager],
    ['contractor planner', principalWith('planner', 'contractor')],
  ])('%s reads both', async (_name, principal) => {
    caller = principal;
    expect(await statuses()).toEqual([200, 200]);
  });

  // Subcontractors have no login (L-061), so their party types hold nothing.
  it('is_refused_to_a_subcontractor', async () => {
    caller = principalWith('subcontractor_pm', 'subcontractor');
    expect(await statuses()).toEqual([404, 404]);
  });

  it('is_refused_to_a_person_who_is_not_on_the_project', async () => {
    caller = {
      ...projectManager,
      assignments: [
        { roleId: 'project_manager', scope: { level: 'project', projectId: PROJECT_A2 } },
      ],
    };
    expect(await statuses()).toEqual([404, 404]);
  });

  // Weather has no discipline or location by nature, so narrowed roles read it too.
  it.each([
    ['consultant resident engineer', principalWith('resident_engineer', 'consultant', narrowed)],
    [
      'consultant quantity surveyor',
      principalWith('consultant_quantity_surveyor', 'consultant', narrowed),
    ],
    ['contractor site engineer', principalWith('site_engineer', 'contractor', narrowed)],
  ])('lets_a_%s_read_it_whatever_their_discipline_and_area', async (_n, principal) => {
    caller = principal;
    expect(await statuses()).toEqual([200, 200]);
  });

  it('refuses_a_change_from_a_reader_without_project_edit', async () => {
    caller = principalWith('project_director', 'developer');
    expect((await patch({ lockWorkingDays: 5 }, '"2"')).statusCode).toBe(403);
  });

  it('answers_a_narrowed_reader_who_tries_to_change_with_403_not_404', async () => {
    caller = principalWith('project_director', 'developer', narrowed);
    expect((await patch({ lockWorkingDays: 5 }, '"2"')).statusCode).toBe(403);
    expect((await get(`${P}/site-settings/editable`)).statusCode).toBe(403);
  });

  it.each([
    ['narrowed project manager', principalWith('project_manager', 'contractor', narrowed)],
    [
      'administrator, who holds no dsr:view',
      {
        ...projectManager,
        hostTenant: true,
        assignments: [{ roleId: 'tenant_admin' as const, scope: { level: 'tenant' as const } }],
      },
    ],
  ])('lets_a_%s_read_the_etag_and_change', async (_name, principal) => {
    caller = principal;
    const read = await get(`${P}/site-settings/editable`);
    expect(read.statusCode).toBe(200);
    const response = await patch({ lockWorkingDays: 4 }, String(read.headers.etag));
    expect(response.statusCode).toBe(200);
  });

  it('accepts_31_days_and_refuses_32', async () => {
    caller = projectManager;
    for (const path of ['weather-observations', 'weather-entries']) {
      const status = async (to: string) =>
        (await get(`${P}/${path}?from=2026-07-01&to=${to}`)).statusCode;
      expect([await status('2026-07-31'), await status('2026-08-01')]).toEqual([200, 400]);
    }
  });

  it('hides_another_project_and_another_tenant', async () => {
    await ingest([reading('2026-07-02T08:00:00Z')], PROJECT_B1, TENANT_B);
    caller = projectManager;
    for (const project of [PROJECT_A2, PROJECT_B1]) {
      const response = await get(`/api/v1/projects/${project}/weather-observations?${WEEK}`);
      expect(response.statusCode).toBe(404);
    }
    const rows = await database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A2 }, (tx) =>
      tx.execute(
        sql`select id from weather_observations union all select project_id from site_project_settings`,
      ),
    );
    expect(rows.rows).toEqual([]);
  });

  it('does_not_list_the_readings_of_another_project_of_the_same_tenant', async () => {
    const day = 'from=2026-09-01&to=2026-09-01';
    await ingest([reading('2026-09-01T08:00:00Z')], PROJECT_A2);
    caller = projectManager;
    const own = await get(`${P}/weather-observations?${day}`);
    expect(weatherObservationListSchema.parse(own.json()).items).toEqual([]);
    const unknown = '99999999-9999-4999-8999-999999999999';
    for (const path of ['site-settings', `weather-observations?${day}`, `weather-entries?${day}`]) {
      expect((await get(`/api/v1/projects/${unknown}/${path}`)).statusCode).toBe(404);
    }
  });
});
