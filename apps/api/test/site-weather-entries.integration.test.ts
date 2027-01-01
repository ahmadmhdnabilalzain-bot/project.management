import { readFileSync } from 'node:fs';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  problemDetailsSchema,
  siteCompanyListSchema,
  weatherEntryListSchema,
  weatherEntrySchema,
} from '@pm/contracts';
import type { PartyType, Principal, RoleId } from '@pm/policy';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { WeatherService } from '../src/modules/site/weather/weather.service.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import {
  ORG_A,
  PROJECT_A1,
  seedTenantsAndProjects,
  TENANT_A,
} from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// Weather typed on site (design 03 section 3.2.1) over HTTP and against a real Postgres as
// pm_app: the demo story, corrections, who may write, and who sees nothing.

interface SeededEntry {
  day: number;
  temperature_max_c: number;
  humidity_max_pct: number;
  wind_max_kmh: number;
  events: ('rain' | 'sandstorm' | 'fog' | 'thunderstorm')[];
  reason: string;
}

const ENGINEER = '11111111-1111-4111-8111-111111111111';
const FOREMAN = '22222222-2222-4222-8222-222222222222';
const CONSULTANT_ORG = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';
const SECOND_ORG = 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2';
const NOT_TAKING_PART = {
  invited: 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1',
  removed: 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2',
  deleted: 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3',
  record_only: 'e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4',
  stranger: 'e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5',
} as const;
const SUSPENDED_ORG = 'e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e6e6e6';

const P = `/api/v1/projects/${PROJECT_A1}`;
const DAY = '2026-07-02';
const ENTRY = `${P}/weather-entries/${DAY}`;
const LIST = `${P}/weather-entries?from=2026-07-01&to=2026-07-03`;
const typed = {
  temperatureMaxC: 46,
  events: ['sandstorm'],
  reason: 'Seen on site: the station feed is not connected.',
};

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

const person = (
  roleId: RoleId,
  partyType: PartyType,
  orgId = ORG_A,
  userId = ENGINEER,
): Principal => ({
  tenantId: TENANT_A,
  userId,
  orgId,
  partyType,
  partyTypeId: TYPE_OF[partyType] ?? '',
  assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT_A1 } }],
});
const engineer = person('site_engineer', 'contractor');
const foreman = person('foreman', 'contractor', ORG_A, FOREMAN);
const consultant = person('resident_engineer', 'consultant', CONSULTANT_ORG);

const get = (url: string) => app.inject({ method: 'GET', url });
const put = (payload: object, ifMatch?: string, url = ENTRY) =>
  app.inject({
    method: 'PUT',
    url,
    payload,
    headers: ifMatch === undefined ? {} : { 'if-match': ifMatch },
  });
const outcome = (response: { statusCode: number; json: () => unknown }) => [
  response.statusCode,
  problemDetailsSchema.parse(response.json()).code,
];
const listed = async (url = LIST) => weatherEntryListSchema.parse((await get(url)).json());

async function participate(
  organisationId: string,
  partyType: string,
  status: string,
  extra: { accessMode?: string; deleted?: boolean } = {},
): Promise<void> {
  await postgres.adminPool.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Weather test organisation', array[$3]) on conflict (id) do nothing`,
    [organisationId, TENANT_A, partyType],
  );
  await postgres.adminPool.query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status, deleted_at)
     values ($1, $2, $3, $4, $5, $6, case when $7 then now() end)`,
    [
      TENANT_A,
      PROJECT_A1,
      organisationId,
      partyType,
      extra.accessMode ?? 'user',
      status,
      extra.deleted ?? false,
    ],
  );
}

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name)
     values ($1, $3, 'Site Engineer'), ($2, $3, 'Foreman')`,
    [ENGINEER, FOREMAN, TENANT_A],
  );
  await participate(ORG_A, 'main_contractor', 'active');
  await participate(CONSULTANT_ORG, 'supervision_consultant', 'active');
  await participate(SECOND_ORG, 'enabling_contractor', 'active');
  await participate(SUSPENDED_ORG, 'main_contractor', 'suspended');
  await participate(NOT_TAKING_PART.invited, 'main_contractor', 'invited');
  await participate(NOT_TAKING_PART.removed, 'main_contractor', 'removed');
  await participate(NOT_TAKING_PART.deleted, 'main_contractor', 'active', { deleted: true });
  await participate(NOT_TAKING_PART.record_only, 'domestic_subcontractor', 'active', {
    accessMode: 'record_only',
  });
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

describe('demo story: type the weather, correct it, the consultant reads it', () => {
  it('records_an_entry_flagged_manual_and_repeating_it_changes_nothing', async () => {
    caller = engineer;
    const first = await put(typed);
    const again = await put(typed);

    expect([first.statusCode, first.headers.etag, again.headers.etag]).toEqual([200, '"1"', '"1"']);
    expect(weatherEntrySchema.parse(first.json())).toMatchObject({
      basis: 'manual',
      date: DAY,
      organisationId: ORG_A,
      temperatureMaxC: 46,
      temperatureMinC: null,
      reason: typed.reason,
      recordedBy: ENGINEER,
      rowVersion: 1,
    });
  });

  it('needs_the_current_version_to_correct_and_keeps_the_old_value', async () => {
    caller = engineer;
    const corrected = { ...typed, temperatureMaxC: 44.5 };

    expect(outcome(await put(corrected))).toEqual([428, 'PRECONDITION_REQUIRED']);
    expect(outcome(await put(corrected, '"9"'))).toEqual([409, 'STALE_VERSION']);
    expect((await put(corrected, '"1"')).headers.etag).toBe('"2"');

    expect((await listed()).items).toMatchObject([{ temperatureMaxC: 44.5, superseded: false }]);
    const all = await listed(`${LIST}&includeSuperseded=true`);
    expect(all.items.map((item) => [item.temperatureMaxC, item.superseded])).toEqual([
      [46, true],
      [44.5, false],
    ]);
    const audit = await postgres.adminPool.query(
      `select 1 from audit_event where action = 'weather_entry.record'`,
    );
    expect(audit.rowCount).toBe(2);
  });

  it('refuses_a_version_for_a_day_that_has_no_entry', async () => {
    caller = engineer;
    const response = await put(typed, '"1"', `${P}/weather-entries/2026-07-03`);
    expect(outcome(response)).toEqual([409, 'STALE_VERSION']);
  });

  it('is_read_by_the_consultant_who_cannot_write_it', async () => {
    caller = consultant;
    const list = await listed();
    expect(list.items).toHaveLength(1);
    expect(list.daysWithoutEntries).toEqual(['2026-07-01', '2026-07-03']);
    expect((await put(typed, '"2"')).statusCode).toBe(403);
  });

  it('lists_typed_days_apart_from_station_evidence', async () => {
    const days = await app
      .get(WeatherService)
      .days(
        { tenantId: TENANT_A, userId: ENGINEER, orgId: ORG_A },
        PROJECT_A1,
        { from: '2026-07-01', to: '2026-07-03' },
        { temperatureAtLeastC: 40 },
      );
    expect(days.manual).toEqual([{ date: DAY, organisationId: ORG_A, evidenceClass: 'manual' }]);
    expect(days.crossed).toEqual([]);
  });

  it.each([
    ['no reason', { temperatureMaxC: 40 }, 400, 'VALIDATION_FAILED'],
    ['a blank reason', { ...typed, reason: '   ' }, 400, 'VALIDATION_FAILED'],
    ['no measure', { reason: 'Calm.' }, 400, 'VALIDATION_FAILED'],
    ['min above max', { ...typed, temperatureMinC: 47 }, 400, 'VALIDATION_FAILED'],
    ['an impossible value', { ...typed, temperatureMaxC: 80 }, 400, 'VALIDATION_FAILED'],
    ['a second decimal', { ...typed, rainMm: 1.25 }, 400, 'VALIDATION_FAILED'],
    ['money in the reason', { ...typed, reason: 'Lost AED 5,000' }, 422, 'MONEY_IN_TEXT'],
  ])('refuses %s', async (_name, body, status, code) => {
    caller = engineer;
    expect(outcome(await put(body, '"2"'))).toEqual([status, code]);
  });

  it('refuses_a_day_that_has_not_come', async () => {
    caller = engineer;
    const response = await put(typed, undefined, `${P}/weather-entries/2999-01-01`);
    expect(outcome(response)).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('who may type weather', () => {
  const day = `${P}/weather-entries/2026-07-05`;
  const week = `${P}/weather-entries?from=2026-07-05&to=2026-07-05`;

  it('lets_a_foreman_correct_only_their_own_entry', async () => {
    caller = foreman;
    expect((await put(typed, undefined, day)).statusCode).toBe(200);
    expect((await put({ ...typed, temperatureMaxC: 45 }, '"1"', day)).statusCode).toBe(200);
    // The engineer's entry of 2 July is not the foreman's.
    expect((await put({ ...typed, temperatureMaxC: 45 }, '"2"')).statusCode).toBe(403);
  });

  it('lets_a_colleague_of_the_same_organisation_correct_it', async () => {
    caller = engineer;
    expect((await put({ ...typed, temperatureMaxC: 43 }, '"2"', day)).statusCode).toBe(200);
  });

  it('refuses_an_organisation_that_does_not_report_for_the_project', async () => {
    caller = person('site_engineer', 'contractor', SECOND_ORG);
    expect((await put(typed, undefined, day)).statusCode).toBe(403);
  });

  it('refuses_another_party_that_tries_to_put_itself_on_the_reporter_list', async () => {
    for (const orgId of [SECOND_ORG, CONSULTANT_ORG]) {
      caller = person('project_manager', 'contractor', orgId);
      const response = await app.inject({
        method: 'PATCH',
        url: `${P}/site-settings`,
        payload: { requiredReporterOrgIds: [orgId] },
        headers: { 'if-match': '"1"' },
      });
      expect(response.statusCode).toBe(403);
    }
  });

  it('keeps_each_reporting_organisation_to_its_own_entry', async () => {
    await postgres.adminPool.query(
      `insert into site_project_settings (tenant_id, project_id, required_reporter_org_ids)
       values ($1, $2, array[$3, $4]::uuid[])`,
      [TENANT_A, PROJECT_A1, ORG_A, SECOND_ORG],
    );
    caller = person('site_engineer', 'contractor', SECOND_ORG);
    const response = await put({ ...typed, temperatureMaxC: 39 }, undefined, day);

    expect(weatherEntrySchema.parse(response.json())).toMatchObject({ rowVersion: 1 });
    expect((await listed(week)).items.map((i) => [i.organisationId, i.temperatureMaxC])).toEqual([
      [ORG_A, 43],
      [SECOND_ORG, 39],
    ]);
  });
});

describe('the reporter list', () => {
  const day = (date: string) => `${P}/weather-entries/${date}`;
  const reportersAre = async (ids: readonly string[]) =>
    postgres.adminPool.query(
      `insert into site_project_settings (tenant_id, project_id, required_reporter_org_ids)
       values ($1, $2, $3::uuid[])
       on conflict (tenant_id, project_id) do update set required_reporter_org_ids = $3::uuid[]`,
      [TENANT_A, PROJECT_A1, ids],
    );
  const setList = async (ids: readonly string[]) => {
    caller = person('project_manager', 'contractor');
    const read = await get(`${P}/site-settings`);
    return app.inject({
      method: 'PATCH',
      url: `${P}/site-settings`,
      payload: { requiredReporterOrgIds: ids },
      headers: { 'if-match': String(read.headers.etag) },
    });
  };

  it.each(['record_only', 'invited', 'removed', 'deleted', 'stranger'] as const)(
    'refuses_a_%s_company_as_reporter',
    async (state) => {
      expect((await setList([NOT_TAKING_PART[state]])).statusCode).toBe(422);
    },
  );

  it('refuses_a_suspended_company_as_reporter', async () => {
    expect((await setList([SUSPENDED_ORG])).statusCode).toBe(422);
  });

  it('falls_back_to_the_main_contractor_when_the_listed_reporter_has_left', async () => {
    await reportersAre([NOT_TAKING_PART.removed]);
    caller = engineer;
    expect((await put(typed, undefined, day('2026-07-07'))).statusCode).toBe(200);
    caller = person('project_manager', 'contractor', NOT_TAKING_PART.removed);
    expect((await put(typed, undefined, day('2026-07-07'))).statusCode).toBe(404);

    // The departed company stays on the stored list without blocking other changes.
    caller = person('project_manager', 'contractor');
    const read = await get(`${P}/site-settings`);
    const response = await app.inject({
      method: 'PATCH',
      url: `${P}/site-settings`,
      payload: { lockWorkingDays: 4 },
      headers: { 'if-match': String(read.headers.etag) },
    });
    expect(response.statusCode).toBe(200);
  });

  /** Resolves once this many sessions of the database are waiting on a lock. */
  const waiting = async (sessions: number) => {
    await expect
      .poll(async () => {
        const { rows } = await postgres.adminPool.query<{ count: number }>(
          `select count(*)::int as count from pg_stat_activity
           where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return rows[0]?.count;
      })
      .toBe(sessions);
  };

  it('stores_one_entry_when_the_same_day_is_sent_at_the_same_time', async () => {
    caller = engineer;
    // Inserts are held back, so both requests are inside their transaction at once.
    const blocker = await postgres.adminPool.connect();
    let responses;
    try {
      await blocker.query('begin');
      await blocker.query('lock table site_weather_entries in share mode');
      const sent = [1, 2].map(async () => put(typed, undefined, day('2026-07-08')));
      await waiting(2);
      await blocker.query('commit');
      responses = await Promise.all(sent);
    } finally {
      blocker.release();
    }
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    const stored = await listed(
      `${P}/weather-entries?from=2026-07-08&to=2026-07-08&includeSuperseded=true`,
    );
    expect(stored.items).toHaveLength(1);
  });
});

describe('a participation that may not write, or sees nothing (RULINGS section 15)', () => {
  const reads = [`${P}/site-settings`, `${P}/weather-observations?from=2026-07-01&to=2026-07-03`];
  const statuses = () =>
    Promise.all([...reads, LIST].map(async (url) => (await get(url)).statusCode));
  const change = () =>
    app.inject({
      method: 'PATCH',
      url: `${P}/site-settings`,
      payload: { lockWorkingDays: 5 },
      headers: { 'if-match': '"1"' },
    });

  it('lets_a_suspended_party_read_and_not_write', async () => {
    caller = person('project_manager', 'contractor', SUSPENDED_ORG);
    expect(await statuses()).toEqual([200, 200, 200]);
    expect((await change()).statusCode).toBe(403);
    expect((await put(typed, undefined, `${P}/weather-entries/2026-07-06`)).statusCode).toBe(403);
  });

  it.each(Object.entries(NOT_TAKING_PART))('shows_a_%s_party_no_project', async (_state, orgId) => {
    caller = person('project_manager', 'contractor', orgId);
    expect(await statuses()).toEqual([404, 404, 404]);
    expect((await change()).statusCode).toBe(404);
    expect((await put(typed)).statusCode).toBe(404);
  });
});

describe('what the database itself refuses', () => {
  const insert = (partyOrgId: string, ownerOrgId: string, date: string) =>
    database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId }, (tx) =>
      tx.execute(sql`
        insert into site_weather_entries
          (tenant_id, project_id, owner_org_id, site_date, time_zone, temperature_max_c, reason, recorded_by)
        values (${TENANT_A}, ${PROJECT_A1}, ${ownerOrgId}, ${date}, 'Asia/Dubai', 40, 'Typed.', ${ENGINEER})`),
    );
  const count = async (partyOrgId: string) =>
    (
      await database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId }, (tx) =>
        tx.execute<{ n: number }>(sql`select count(*)::int as n from site_weather_entries`),
      )
    ).rows[0]?.n;
  const refused = { cause: { code: '42501' } };

  it('an_entry_under_another_organisations_name', async () => {
    await expect(insert(ORG_A, SECOND_ORG, '2026-06-01')).rejects.toMatchObject(refused);
    await expect(insert(ORG_A, ORG_A, '2026-06-01')).resolves.toBeDefined();
  });

  it.each([['suspended', SUSPENDED_ORG], ...Object.entries(NOT_TAKING_PART)])(
    'an_entry_from_a_%s_party',
    async (_state, orgId) => {
      await expect(insert(orgId, orgId, '2026-06-02')).rejects.toMatchObject(refused);
    },
  );

  it.each(Object.entries(NOT_TAKING_PART))('any_row_to_a_%s_party', async (_state, orgId) => {
    expect(await count(orgId)).toBe(0);
    expect(await count(SUSPENDED_ORG)).toBeGreaterThan(0);
  });

  it('a_change_or_removal_of_what_was_recorded', async () => {
    for (const statement of [
      sql`update site_weather_entries set temperature_max_c = 0`,
      sql`delete from site_weather_entries`,
    ]) {
      await expect(
        database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: ORG_A }, (tx) =>
          tx.execute(statement),
        ),
      ).rejects.toMatchObject(refused);
    }
  });
});

describe('demo story from the demo seed', () => {
  const seed = (
    parse(
      readFileSync(
        new URL('../../../docs/design/demo-seed/26-provisional-site-weather.yaml', import.meta.url),
        'utf8',
      ),
    ) as { provisional_site_weather: { manual_entries: SeededEntry[] } }
  ).provisional_site_weather.manual_entries;
  /** The seed counts days from the clone day. */
  const siteDay = (offset: number) =>
    new Date(Date.parse('2026-03-15T00:00:00Z') + offset * 86_400_000).toISOString().slice(0, 10);

  it('types_each_seeded_day_and_the_consultant_reads_them_as_manual_weather', async () => {
    caller = engineer;
    for (const entry of seed) {
      const response = await put(
        {
          temperatureMaxC: entry.temperature_max_c,
          humidityMaxPct: entry.humidity_max_pct,
          windMaxKmh: entry.wind_max_kmh,
          events: entry.events,
          reason: entry.reason,
        },
        undefined,
        `${P}/weather-entries/${siteDay(entry.day)}`,
      );
      expect(response.statusCode).toBe(200);
    }

    caller = consultant;
    const first = Math.min(...seed.map((entry) => entry.day));
    const list = await listed(`${P}/weather-entries?from=${siteDay(first)}&to=${siteDay(-1)}`);
    expect(list.items.map((item) => [item.date, item.basis, item.reason])).toEqual(
      seed.map((entry) => [siteDay(entry.day), 'manual', entry.reason]),
    );
  });
});

describe('the companies of the site', () => {
  const companies = async () => {
    const response = await get(`${P}/site-companies`);
    expect(response.statusCode).toBe(200);
    return siteCompanyListSchema.parse(response.json()).items;
  };

  it('names the companies with a login, and which of them can report today', async () => {
    caller = engineer;
    // An earlier test left a removed company on the required list, which would keep its name.
    await postgres.adminPool.query(
      `update site_project_settings set required_reporter_org_ids = '{}' where project_id = $1`,
      [PROJECT_A1],
    );

    const found = new Map((await companies()).map((one) => [one.organisationId, one.canReport]));

    expect(found.get(ORG_A)).toBe(true);
    expect(found.get(CONSULTANT_ORG)).toBe(true);
    expect(found.get(SUSPENDED_ORG)).toBe(false);
    // Removed, deleted, and on no setting or entry: nothing of theirs needs a name.
    expect(found.has(NOT_TAKING_PART.removed)).toBe(false);
    expect(found.has(NOT_TAKING_PART.deleted)).toBe(false);
    expect(found.has(NOT_TAKING_PART.record_only)).toBe(false);
    expect(found.has(NOT_TAKING_PART.stranger)).toBe(false);
  });

  it('keeps the name of a removed company that a setting still refers to', async () => {
    caller = engineer;
    await postgres.adminPool.query(
      `insert into site_project_settings (tenant_id, project_id, required_reporter_org_ids, updated_by)
       values ($1, $2, array[$3]::uuid[], $4)
       on conflict (tenant_id, project_id)
       do update set required_reporter_org_ids = excluded.required_reporter_org_ids`,
      [TENANT_A, PROJECT_A1, NOT_TAKING_PART.removed, ENGINEER],
    );

    const found = new Map((await companies()).map((one) => [one.organisationId, one.canReport]));

    expect(found.get(NOT_TAKING_PART.removed)).toBe(false);
  });

  it('is absent for a company that takes no part', async () => {
    caller = person('site_engineer', 'contractor', NOT_TAKING_PART.stranger);

    expect((await get(`${P}/site-companies`)).statusCode).toBe(404);
  });
});
