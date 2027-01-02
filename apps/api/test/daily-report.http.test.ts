import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { dsrSchema, problemDetailsSchema, type Dsr } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type BlockerFixture,
  type Company,
  principalOf,
  provisionBlockerFixture,
  role,
} from './support/blocker-fixture.js';
import { startBlockerApp } from './support/blocker-app.js';
import { PROJECT_A1 } from './support/project-structure-fixture.js';

// The daily site report over HTTP against a real Postgres as pm_app (design 03, M06-6a).

let f: BlockerFixture;
let main: Company;
let consultant: Company;
let enabling: Company;
let app: NestFastifyApplication;
let caller: Principal | undefined;

const BASE = `/api/v1/projects/${PROJECT_A1}`;
const siteDay = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(
    Date.now() + offset * 86_400_000,
  );
const TODAY = siteDay();

beforeAll(async () => {
  f = await provisionBlockerFixture();
  main = await f.company('main_contractor');
  enabling = await f.company('enabling_contractor');
  consultant = await f.company('supervision_consultant');
  for (const company of [main, enabling, consultant]) {
    await f.db.adminExec(
      `insert into project_members (tenant_id, project_id, user_id, participant_id)
       select tenant_id, project_id, $2, id from participants
        where organisation_id = $1 and project_id = $3`,
      [company.orgId, company.userId, PROJECT_A1],
    );
  }
  app = await startBlockerApp(f, () => caller);
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

/** As sign-in sets it: without the party type, the ceiling of spec 01 3.7 allows nothing. */
const signedIn = (company: Company, ...roles: Parameters<typeof principalOf>[1]): Principal => ({
  ...principalOf(company, roles),
  partyTypeId: company.partyType,
});
/** A real assignment states its limits; one without a list writes no line of work. */
const UNLIMITED = { disciplines: 'all', locationPrefixes: 'all' } as const;
const asEngineer = () => {
  caller = signedIn(main, role('site_engineer', UNLIMITED));
};
const asManager = () => {
  caller = signedIn(main, role('project_manager'));
};
const asConsultant = () => {
  caller = signedIn(
    consultant,
    role('resident_engineer', { disciplines: ['MEP'], locationPrefixes: [f.towerAPath] }),
  );
};

const get = (path: string) => app.inject({ method: 'GET', url: `${BASE}${path}` });
const send = (
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
  v?: number,
) =>
  app.inject({
    method,
    url: `${BASE}${path}`,
    ...(v === undefined ? {} : { headers: { 'if-match': `"${String(v)}"` } }),
    ...(payload === undefined ? {} : { payload }),
  });
const code = (response: { statusCode: number; json: () => unknown }) => [
  response.statusCode,
  problemDetailsSchema.parse(response.json()).code,
];
const dsr = (response: { statusCode: number; json: () => unknown }): Dsr => {
  expect(response.statusCode).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};
const open = async (date = TODAY, body: object = {}) =>
  dsr(await send('PUT', `/daily-reports/by-key/${date}`, body));
const compilerSection = (report: Dsr) => {
  const [section] = report.sections;
  if (section === undefined) throw new Error('The report has no section.');
  return section;
};
const line = (extra: object = {}) => ({
  locationId: f.towerA,
  workTypeText: 'Blockwork',
  description: 'Level 6 partitions',
  quantityDone: 40,
  uom: 'm2',
  ...extra,
});

describe('opening the day', () => {
  it('makes the report once, with its section, and returns it after that', async () => {
    asEngineer();
    const first = await send('PUT', `/daily-reports/by-key/${TODAY}`, {});
    const again = await send('PUT', `/daily-reports/by-key/${TODAY}`, {});

    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    const report = dsr(first);
    expect(dsr(again).id).toBe(report.id);
    expect(report).toMatchObject({ status: 'draft', organisationId: main.orgId, weather: null });
    expect(report.ref).toMatch(new RegExp(`^DSR-MT1-${TODAY.replaceAll('-', '')}-`));
    expect(report.sections).toMatchObject([
      { organisationId: main.orgId, isCompilerSection: true, status: 'draft' },
    ]);
  });

  it('refuses tomorrow, and an old day without its reason', async () => {
    asEngineer();
    const tomorrow = await send('PUT', `/daily-reports/by-key/${siteDay(1)}`, {});
    const old = await send('PUT', `/daily-reports/by-key/${siteDay(-30)}`, {});
    const late = await open(siteDay(-30), { lateReason: 'Entered after the site office moved.' });

    expect(tomorrow.statusCode).toBe(400);
    expect(code(old)).toEqual([422, 'DSR_LATE_REASON_REQUIRED']);
    expect(late.lateEntry).toBe(true);
  });

  it('keeps a draft from every company that does not write it', async () => {
    asEngineer();
    const report = await open();

    asConsultant();
    const read = await get(`/daily-reports/${report.id}`);
    const listed = await get(`/daily-reports?from=${TODAY}&to=${TODAY}`);
    caller = signedIn(enabling, role('project_manager'));
    const other = await get(`/daily-reports/${report.id}`);

    expect(read.statusCode).toBe(404);
    expect(listed.json()).toEqual({ items: [], nextCursor: null });
    expect(other.statusCode).toBe(404);
  });
});

describe('writing the day', () => {
  it('changes the header on the version read, and asks why the site stopped', async () => {
    asEngineer();
    const report = await open();

    const silent = await send(
      'PATCH',
      `/daily-reports/${report.id}`,
      { siteStatus: 'stopped' },
      report.rowVersion,
    );
    const saved = dsr(
      await send(
        'PATCH',
        `/daily-reports/${report.id}`,
        { siteStatus: 'working', workingHoursStart: '06:00' },
        report.rowVersion,
      ),
    );
    const stale = await send(
      'PATCH',
      `/daily-reports/${report.id}`,
      { siteStatus: 'partial', stopReason: 'Wind' },
      report.rowVersion,
    );

    expect(silent.statusCode).toBe(400);
    expect(saved).toMatchObject({ siteStatus: 'working', workingHoursStart: '06:00' });
    expect(code(stale)).toEqual([409, 'STALE_VERSION']);
  });

  it('records the typed weather as manual, and says when nothing tells it', async () => {
    asEngineer();
    const report = await open();
    const missing = await send('PUT', `/daily-reports/${report.id}/weather`, {});
    const typed = dsr(
      await send('PUT', `/daily-reports/${report.id}/weather`, {
        typed: {
          minTempC: 24,
          maxTempC: 38,
          maxHumidityPct: null,
          maxWindKmh: 18,
          rainMm: null,
          events: [],
          reason: 'Seen on site.',
        },
      }),
    );

    expect(code(missing)).toEqual([422, 'DSR_WEATHER_MISSING']);
    expect(typed.weather).toMatchObject({ basis: 'manual', maxTempC: 38 });
  });

  it('adds a line once, rewrites and removes it, and hands the section over', async () => {
    asEngineer();
    const report = await open();
    const section = compilerSection(report);
    const path = `/dsr-sections/${section.id}`;
    const empty = await send('POST', `${path}/submit`, undefined, section.rowVersion);
    const clientId = randomUUID();

    const added = await send('POST', `${path}/work-lines`, line({ clientId }));
    const repeated = await send('POST', `${path}/work-lines`, line({ clientId }));

    expect(code(empty)).toEqual([422, 'DSR_SECTION_EMPTY']);
    expect([added.statusCode, repeated.statusCode]).toEqual([201, 200]);
    const [work] = compilerSection(dsr(repeated)).workLines;
    if (work === undefined) throw new Error('The line is missing.');
    const rewritten = dsr(
      await send(
        'PUT',
        `${path}/work-lines/${work.id}`,
        line({ quantityDone: 55 }),
        work.rowVersion,
      ),
    );
    expect(compilerSection(rewritten).workLines).toMatchObject([{ quantityDone: 55 }]);
    const removed = dsr(
      await send('DELETE', `${path}/work-lines/${work.id}`, undefined, work.rowVersion + 1),
    );
    expect(compilerSection(removed).workLines).toEqual([]);

    await send('POST', `${path}/work-lines`, line());
    const now = compilerSection(await open());
    const submitted = dsr(await send('POST', `${path}/submit`, undefined, now.rowVersion));
    expect(compilerSection(submitted).status).toBe('submitted');
    const late = await send('POST', `${path}/work-lines`, line());
    expect(code(late)).toEqual([422, 'DSR_NOT_EDITABLE']);
  });

  it('refuses a price, an unknown place and a quantity without a unit', async () => {
    asEngineer();
    const report = await open(siteDay(-1));
    const path = `/dsr-sections/${compilerSection(report).id}/work-lines`;

    const priced = await send('POST', path, line({ description: 'Paid AED 4,000 for blocks' }));
    const nowhere = await send('POST', path, line({ locationId: randomUUID() }));
    const unitless = await send('POST', path, line({ uom: null }));

    expect(code(priced)).toEqual([422, 'MONEY_IN_TEXT']);
    expect([nowhere.statusCode, unitless.statusCode]).toEqual([400, 400]);
  });

  it('lets the compiler open another company’s section, which only that company writes', async () => {
    asManager();
    const report = await open(siteDay(-1));
    const opened = dsr(
      await send('POST', `/daily-reports/${report.id}/sections`, {
        organisationId: enabling.orgId,
      }),
    );
    const theirs = opened.sections.find((one) => one.organisationId === enabling.orgId);
    if (theirs === undefined) throw new Error('The section is missing.');

    const mine = await send('POST', `/dsr-sections/${theirs.id}/work-lines`, line());
    caller = signedIn(enabling, role('site_engineer', UNLIMITED));
    const read = await get(`/daily-reports/${report.id}`);
    const written = await send('POST', `/dsr-sections/${theirs.id}/work-lines`, line());

    expect(mine.statusCode).toBe(403);
    expect(read.statusCode).toBe(200);
    expect(written.statusCode).toBe(201);
  });
});
