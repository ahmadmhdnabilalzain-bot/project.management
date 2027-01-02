// What held the work up (design 03 section 3.1, `dsr_hindrances`): entries of a section with their
// hours, crews, trades and cause, and no money.
import { randomUUID } from 'node:crypto';
import { type Dsr, dsrSchema, HINDRANCE_LIMITS } from '@pm/contracts';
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
const base = () => `/dsr-sections/${own().id}/hindrances`;
const again = async () => {
  report = read(await w.call('GET', `/daily-reports/${report.id}`));
};
const first = () => {
  const [one] = own().hindrances;
  if (one === undefined) throw new Error('no hindrance');
  return one;
};

const STOPPAGE = {
  category: 'weather',
  description: 'Sandstorm, crane stopped.',
  startAt: '2027-01-01T06:00:00.000Z',
  endAt: '2027-01-01T08:30:00.000Z',
  hoursLost: 2.5,
  crewIdleCount: 12,
  causeClass: 'neutral',
  neutralCause: 'weather',
  weatherEvent: 'sandstorm',
};

describe('a hindrance', () => {
  it('is added once for one client id, with its place and trades', async () => {
    const clientId = randomUUID();
    const request = { ...STOPPAGE, clientId, locationId: w.f.towerA, tradeCodes: ['mason'] };

    const added = await w.call('POST', base(), request);
    const replayed = await w.call('POST', base(), request);
    report = read(replayed);

    expect([added.statusCode, replayed.statusCode]).toEqual([201, 200]);
    expect(own().hindrances).toEqual([
      expect.objectContaining({ ...request, causeAuthorityKind: null, rowVersion: 1 }),
    ]);
  });

  it.each([
    ['a trade the host does not have', { tradeCodes: ['juggler'] }],
    ['a place of no project', { locationId: randomUUID() }],
    ['weather with no hours', { hoursLost: null }],
  ])('is refused with %s', async (_what, wrong) => {
    const response = await w.call('POST', base(), { ...STOPPAGE, ...wrong });

    expect(response.statusCode, response.body).toBe(400);
  });

  it.each([
    ['dsr_hindrances_weather', `neutral_cause = null, cause_class = 'unknown'`],
    ['dsr_hindrances_neutral', `neutral_cause = null`],
    ['dsr_hindrances_authority', `cause_authority_kind = 'utility'`],
    ['dsr_hindrances_times', `end_at = start_at - interval '1 second'`],
    ['dsr_hindrances_hours', `hours_lost = 24.5`],
  ])('is held by the database to %s', async (constraint, change) => {
    const write = w.f.db.postgres.adminPool.query(`update dsr_hindrances set ${change}`);

    await expect(write).rejects.toThrow(new RegExp(constraint));
  });

  it('is written under its own company only, which the database holds', async () => {
    const section = own();
    const write = w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      (tx) =>
        tx.execute(
          sql`insert into dsr_hindrances
                  (tenant_id, project_id, section_id, owner_org_id, category, description, lang,
                   start_at, cause_class)
                values (${TENANT_A}, ${PROJECT_A1}, ${section.id}, ${w.consultant.orgId}, 'access',
                        'x', 'en', now(), 'unknown')`,
        ),
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining('row-level security') as string },
    });
  });

  it('is rewritten and removed on the version read', async () => {
    const added = read(
      await w.call('POST', base(), {
        category: 'access',
        description: 'Gate closed.',
        startAt: '2027-01-01T05:00:00Z',
        causeClass: 'owner',
      }),
    );
    report = added;
    const held = (category: string) => {
      const found = own().hindrances.find((one) => one.category === category);
      if (found === undefined) throw new Error(`no ${category} hindrance`);
      return found;
    };
    const [stoppage, other] = [held('weather'), held('access')];
    const path = `${base()}/${stoppage.id}`;
    const changed = { ...STOPPAGE, hoursLost: 3, locationId: w.f.towerA };

    const stale = await w.call('PUT', path, changed, 9);
    report = read(await w.call('PUT', path, changed, stoppage.rowVersion));
    const updated = held('weather');
    report = read(await w.call('DELETE', `${base()}/${other.id}`, undefined, other.rowVersion));

    expect(stale.statusCode).toBe(409);
    expect(updated).toMatchObject({ hoursLost: 3, tradeCodes: [], rowVersion: 2 });
    expect(own().hindrances.map((one) => one.category)).toEqual(['weather']);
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
      { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 1 }] },
      report.rowVersion,
    ),
  );
  report = read(
    await w.call('PUT', `/daily-reports/${report.id}/weather`, {
      typed: {
        minTempC: 20,
        maxTempC: 30,
        maxHumidityPct: null,
        maxWindKmh: null,
        rainMm: null,
        events: [],
        reason: 'Seen on site.',
      },
    }),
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
}

const storedHash = () =>
  w.f.db.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
    async (tx) => {
      const found = await reports.find(tx, PROJECT_A1, { orgId: w.engineer.orgId }, report.id);
      if (found === undefined) throw new Error('no report');
      return storedReportHash(tx, await reports.family(tx, found));
    },
  );

describe('a hindrance in a locked report', () => {
  const amend = (change: object) =>
    w.call('POST', `/daily-reports/${report.id}/amendments`, {
      sectionId: own().id,
      reason: 'Read from the wrong sheet',
      hindrances: [{ hindranceId: first().id, ...change }],
    });

  beforeAll(async () => {
    await sendAndLock();
    await again();
  });

  it('is part of the hash, and corrected beside it', async () => {
    const hash = await storedHash();

    const corrected = read(await amend({ hoursLost: 4, endAt: '2027-01-01T10:00:00.000Z' }));

    expect(corrected.amendments[0]?.changes).toEqual([
      expect.objectContaining({ target: 'hindrance', field: 'endAt', before: STOPPAGE.endAt }),
      expect.objectContaining({ field: 'hoursLost', before: 3, after: 4 }),
    ]);
    expect(corrected.sections[0]?.hindrances[0]?.hoursLost).toBe(3);
    expect([hash, await storedHash()]).toEqual([corrected.lockedHash, corrected.lockedHash]);
  });

  it('records no change for the same time written another way', async () => {
    const response = await amend({
      startAt: '2027-01-01T06:00:00Z',
      endAt: '2027-01-01T10:00:00Z',
      crewIdleCount: 13,
    });

    const [, second] = read(response).amendments;
    expect(second?.changes.map((one) => one.field)).toEqual(['crewIdleCount']);
  });

  it.each([
    ['ends before it starts', { endAt: '2027-01-01T01:00:00Z' }],
    ['loses the weather cause', { causeClass: 'owner' }],
    ['holds an amount', { description: 'Cost AED 900.' }],
  ])('is refused a correction that %s', async (_what, change) => {
    const response = await amend(change);

    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
  });

  it('cannot change itself, whoever writes the row', async () => {
    const write = w.f.db.postgres.adminPool.query(
      `update dsr_hindrances set crew_idle_count = 1 where deleted_at is null`,
    );

    await expect(write).rejects.toThrow(/the section is not open for writing/);
  });

  it('is corrected only by the company whose it is', async () => {
    w.as(w.consultant);
    const response = await amend({ crewIdleCount: 1 });
    w.as(w.engineer);

    expect(response.statusCode).toBe(403);
  });
});

describe('the most hindrances a report takes', () => {
  it('takes the last one and refuses the next', async () => {
    const yesterday = new Date(Date.parse(TODAY) - 86_400_000).toISOString().slice(0, 10);
    report = read(await w.call('PUT', `/daily-reports/by-key/${yesterday}`, {}));
    report = read(await w.call('POST', base(), STOPPAGE));
    await w.f.db.postgres.adminPool.query(
      `insert into dsr_hindrances
         (tenant_id, project_id, section_id, owner_org_id, category, description, lang, start_at,
          cause_class)
       select tenant_id, project_id, section_id, owner_org_id, 'access', 'x', 'en', start_at,
              'unknown'
         from dsr_hindrances, generate_series(1, $2) where section_id = $1`,
      [own().id, HINDRANCE_LIMITS.perReport - 2],
    );

    const last = await w.call('POST', base(), STOPPAGE);
    const over = await w.call('POST', base(), STOPPAGE);

    expect([last.statusCode, over.statusCode], over.body).toEqual([201, 400]);
  });
});
