// The visitors of a section (design 03 section 3.1, `dsr_visitors`): a company, a number of people,
// why they came and when. No person is named here.
import { randomUUID } from 'node:crypto';
import { type Dsr, dsrSchema, DSR_VISITOR_LIMITS } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lockReport, storedReportHash } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

let w: ReportWorld;
let report: Dsr;
const reports = new ReportRepository();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(Date.now());

beforeAll(async () => {
  w = await startReportWorld();
  w.as(w.engineer);
  report = read(await w.call('PUT', `/daily-reports/by-key/${TODAY}`, {}));
});

afterAll(() => w.stop());

function read(response: { statusCode: number; body: string; json: () => unknown }): Dsr {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
}

const own = () => {
  const section = report.sections.find((one) => one.isCompilerSection);
  if (section === undefined) throw new Error('no compiler section');
  return section;
};
const base = () => `/dsr-sections/${own().id}/visitors`;
const again = async () => {
  report = read(await w.call('GET', `/daily-reports/${report.id}`));
};
/** The visit the tests rewrite and correct. */
const first = () => {
  const one = own().visitors.find((visit) => visit.visitorOrganisation === 'Civil Defence');
  if (one === undefined) throw new Error('no visit of Civil Defence');
  return one;
};

const VISITOR = {
  visitorOrganisation: 'Civil Defence',
  partyClass: 'authority',
  headcount: 2,
  purpose: 'Check of the temporary fire points.',
  timeIn: `${TODAY}T05:00:00.000Z`,
  timeOut: `${TODAY}T06:30:00.000Z`,
};

describe('a visit', () => {
  it('is recorded once for one client id, with its company on record', async () => {
    const request = { ...VISITOR, clientId: randomUUID(), visitorOrgId: w.consultant.orgId };

    const added = await w.call('POST', base(), request);
    const replayed = await w.call('POST', base(), request);
    report = read(replayed);

    expect([added.statusCode, replayed.statusCode]).toEqual([201, 200]);
    expect(own().visitors).toEqual([expect.objectContaining({ ...request, lang: 'en' })]);
  });

  it.each([
    ['a company that is not on the project', { visitorOrgId: randomUUID() }, 400],
    ['a leaving before the arrival', { timeOut: `${TODAY}T04:59:00.000Z` }, 400],
    ['nobody', { headcount: 0 }, 400],
    ['an amount of money', { purpose: 'Collect AED 900.' }, 422],
  ])('is refused with %s', async (_what, wrong, status) => {
    const response = await w.call('POST', base(), { ...VISITOR, ...wrong });

    expect(response.statusCode, response.body).toBe(status);
  });

  it.each([
    ['another company', () => w.consultant.orgId, 2, 'row-level security'],
    ['nobody', () => w.engineer.orgId, 0, 'dsr_visitors_headcount'],
  ])('is not written for %s, which the database holds', async (_what, owner, headcount, held) => {
    const section = own();
    const write = w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      (tx) =>
        tx.execute(
          sql`insert into dsr_visitors
                  (tenant_id, project_id, section_id, owner_org_id, visitor_organisation,
                   party_class, headcount, purpose, time_in, lang)
                values (${TENANT_A}, ${PROJECT_A1}, ${section.id}, ${owner()}, 'x', 'authority',
                        ${headcount}, 'x', now(), 'en')`,
        ),
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining(held) as string },
    });
  });

  it('does not leave before arriving, which the database holds too', async () => {
    const write = w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      (tx) =>
        tx.execute(
          sql`insert into dsr_visitors
                  (tenant_id, project_id, section_id, owner_org_id, visitor_organisation,
                   party_class, headcount, purpose, time_in, time_out, lang)
                values (${TENANT_A}, ${PROJECT_A1}, ${own().id}, ${w.engineer.orgId}, 'x',
                        'authority', 1, 'x', now(), now() - interval '1 minute', 'en')`,
        ),
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining('dsr_visitors_times') as string },
    });
  });

  it.each([
    ['a company that is not on the project', { visitorOrgId: randomUUID() }, 'body.visitorOrgId'],
    ['a leaving before the arrival', { timeOut: `${TODAY}T04:59:00.000Z` }, 'body.timeOut'],
  ])('is not rewritten with %s', async (_what, wrong, field) => {
    const path = `${base()}/${first().id}`;

    const response = await w.call('PUT', path, { ...VISITOR, ...wrong }, first().rowVersion);

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe(field);
  });

  it('is changed by its own company only, which the database holds', async () => {
    const changed = await w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.consultant.orgId },
      (tx) => tx.execute(sql`update dsr_visitors set headcount = 9 where id = ${first().id}`),
    );

    expect(changed.rowCount).toBe(0);
  });

  it('is rewritten and removed on the version read', async () => {
    report = read(await w.call('POST', base(), { ...VISITOR, visitorOrganisation: 'Lift maker' }));
    const named = (name: string) => {
      const found = own().visitors.find((one) => one.visitorOrganisation === name);
      if (found === undefined) throw new Error(`no visit of ${name}`);
      return found;
    };
    const [kept, dropped] = [named('Civil Defence'), named('Lift maker')];
    const path = `${base()}/${kept.id}`;
    const changed = { ...VISITOR, headcount: 3, timeOut: null };

    const stale = await w.call('PUT', path, changed, 9);
    report = read(await w.call('PUT', path, changed, kept.rowVersion));
    const updated = named('Civil Defence');
    report = read(await w.call('DELETE', `${base()}/${dropped.id}`, undefined, dropped.rowVersion));

    expect(stale.statusCode).toBe(409);
    expect(updated).toMatchObject({ headcount: 3, timeOut: null, visitorOrgId: null });
    expect(own().visitors.map((one) => one.visitorOrganisation)).toEqual(['Civil Defence']);
  });

  it('is refused once the report holds its full number', async () => {
    const section = own();
    await w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      (tx) =>
        tx.execute(
          sql`insert into dsr_visitors
                  (tenant_id, project_id, section_id, owner_org_id, visitor_organisation,
                   party_class, headcount, purpose, time_in, lang)
              select ${TENANT_A}, ${PROJECT_A1}, ${section.id}, ${w.engineer.orgId}, 'Surveyor',
                     'verifier', 1, 'Survey.', now(), 'en'
                from generate_series(1, ${DSR_VISITOR_LIMITS.perReport - 1})`,
        ),
    );

    const response = await w.call('POST', base(), VISITOR);

    expect(response.statusCode, response.body).toBe(400);
  });

  it('does not make a section worth sending by itself', async () => {
    const response = await w.call(
      'POST',
      `/daily-reports/${report.id}/submit`,
      undefined,
      report.rowVersion,
    );

    expect(response.statusCode, response.body).toBe(422);
  });
});

/** Sends the report, winds the clock past the lock day, which only a test may do, and locks it. */
async function sendAndLock(): Promise<void> {
  report = read(await w.call('PUT', `/daily-reports/by-key/${TODAY}`, {}));
  report = read(
    await w.call('POST', `/dsr-sections/${own().id}/work-lines`, {
      locationId: w.f.towerA,
      workTypeText: 'Blockwork',
      description: 'Level 6 partitions',
    }),
  );
  report = read(
    await w.call(
      'PATCH',
      `/daily-reports/${report.id}`,
      { siteStatus: 'working' },
      report.rowVersion,
    ),
  );
  report = read(
    await w.call(
      'PUT',
      `/daily-reports/${report.id}/weather`,
      {
        typed: {
          minTempC: 18,
          maxTempC: 27,
          maxHumidityPct: null,
          maxWindKmh: null,
          rainMm: null,
          events: [],
          reason: 'Read on site.',
        },
      },
      report.rowVersion,
    ),
  );
  report = read(
    await w.call(
      'PATCH',
      `/daily-reports/${report.id}`,
      { typedManpower: [{ tradeCode: 'mason', headcount: 7 }] },
      report.rowVersion,
    ),
  );
  report = read(
    await w.call('POST', `/daily-reports/${report.id}/submit`, undefined, report.rowVersion),
  );
  const client = await w.f.db.postgres.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `update daily_site_reports set lock_due_at = now() - interval '1 minute' where id = $1`,
      [report.id],
    );
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
  const deps = { database: w.f.db.database, reports, audit: new AuditWriter() };
  const due = {
    tenantId: TENANT_A,
    projectId: PROJECT_A1,
    reportId: report.id,
    ownerOrgId: w.engineer.orgId,
  };
  expect(await lockReport(deps, due, new Date())).toBe(true);
  await again();
}

describe('a visit of a locked report', () => {
  beforeAll(sendAndLock);

  const amend = (change: object) =>
    w.call('POST', `/daily-reports/${report.id}/amendments`, {
      sectionId: own().id,
      reason: 'Read from the gate book.',
      visitors: [{ visitorId: first().id, ...change }],
    });

  it('is part of the hash of what was locked', async () => {
    const hash = await w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      async (tx) => {
        const found = await reports.find(tx, PROJECT_A1, { orgId: w.engineer.orgId }, report.id);
        if (found === undefined) throw new Error('no report');
        return storedReportHash(tx, await reports.family(tx, found));
      },
    );

    expect([hash, report.status]).toEqual([report.lockedHash, 'locked']);
  });

  it('cannot change itself, whoever writes the row', async () => {
    const write = w.f.db.postgres.adminPool.query(
      `update dsr_visitors set headcount = 9 where deleted_at is null`,
    );

    await expect(write).rejects.toThrow(/the section is not open for writing/);
  });

  it('is amended beside the locked value', async () => {
    const id = first().id;

    const amended = read(await amend({ timeOut: `${TODAY}T07:00:00.000Z` }));

    expect(amended.amendments.at(-1)?.changes).toEqual([
      { target: 'visitor', id, field: 'timeOut', before: null, after: `${TODAY}T07:00:00.000Z` },
    ]);
    expect(amended.lockedHash).toBe(report.lockedHash);
  });

  it.each([
    ['a leaving before the arrival', { timeOut: `${TODAY}T04:00:00.000Z` }, 400],
    ['the same arrival written another way', { timeIn: `${TODAY}T05:00:00Z` }, 400],
    ['an amount of money', { purpose: 'Collect AED 900.' }, 422],
  ])('is not amended with %s', async (_what, change, status) => {
    const response = await amend(change);

    expect(response.statusCode, response.body).toBe(status);
  });
});
