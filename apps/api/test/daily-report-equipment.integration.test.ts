// The machines on site (design 03 section 3.1, `dsr_equipment_lines`): lines of a section, beside
// the work lines and under the same rules.
import { randomUUID } from 'node:crypto';
import { DSR_LIMITS, type Dsr, dsrSchema } from '@pm/contracts';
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
const base = () => `/dsr-sections/${own().id}/equipment-lines`;
const again = async () => {
  report = read(await w.call('GET', `/daily-reports/${report.id}`));
};
const machines = () => own().equipmentLines;
const first = () => {
  const [line] = machines();
  if (line === undefined) throw new Error('no line');
  return line;
};

const CRANE = {
  plantCategory: 'tower_crane',
  quantity: 2,
  status: 'working',
  hoursWorking: 15.5,
  hoursIdle: 2.5,
};

describe('a line of equipment', () => {
  it('is added once for one client id, with no hours where none are given', async () => {
    const clientId = randomUUID();

    const added = await w.call('POST', base(), { ...CRANE, clientId });
    const replayed = await w.call('POST', base(), { ...CRANE, clientId });
    report = read(replayed);

    expect([added.statusCode, replayed.statusCode]).toEqual([201, 200]);
    expect(machines()).toEqual([
      expect.objectContaining({ ...CRANE, clientId, hoursBreakdown: 0, rowVersion: 1 }),
    ]);
  });

  it.each([
    ['more hours than its machines have', { quantity: 1, hoursWorking: 20, hoursIdle: 4.1 }],
    ['a kind of machine the list does not have', { plantCategory: 'rocket' }],
    ['no machine', { quantity: 0 }],
    ['hours finer than a tenth', { hoursWorking: 1.25 }],
    ['less than no hours', { hoursIdle: -1 }],
  ])('is refused with %s', async (_what, wrong) => {
    const response = await w.call('POST', base(), { ...CRANE, ...wrong });

    expect(response.statusCode, response.body).toBe(400);
  });

  it('takes exactly the whole day of each machine', async () => {
    const response = await w.call('POST', base(), {
      plantCategory: 'generator',
      quantity: 1,
      status: 'standby',
      hoursWorking: 0.1,
      hoursIdle: 0.2,
      hoursBreakdown: 23.7,
    });

    expect(response.statusCode, response.body).toBe(201);
  });

  it('is held to the day of its machines by the database too', async () => {
    const write = w.f.db.postgres.adminPool.query(
      `update dsr_equipment_lines set hours_working = 49 where plant_category = 'tower_crane'`,
    );

    await expect(write).rejects.toThrow(/dsr_equipment_lines_hours/);
  });

  it('is rewritten and removed on the version read', async () => {
    await again();
    const line = first();
    const path = `${base()}/${line.id}`;
    const changed = { ...CRANE, status: 'breakdown', hoursWorking: 4, hoursBreakdown: 12 };

    const stale = await w.call('PUT', path, changed, 9);
    report = read(await w.call('PUT', path, changed, line.rowVersion));
    const updated = first();
    const removed = read(
      await w.call('DELETE', `${base()}/${machines()[1]?.id ?? ''}`, undefined, 1),
    );

    expect(stale.statusCode).toBe(409);
    expect(updated).toMatchObject({ ...changed, rowVersion: 2 });
    expect(removed.sections[0]?.equipmentLines.map((one) => one.id)).toEqual([line.id]);
  });

  it('is not found in the section of another report or under an unknown id', async () => {
    const response = await w.call('PUT', `${base()}/${randomUUID()}`, CRANE, 1);

    expect(response.statusCode).toBe(404);
  });

  it('is written under its own company only, which the database holds', async () => {
    const section = own();
    // The compiling company's scope, so the open section is seen; the row names another company.
    const write = (ownerOrgId: string) =>
      w.f.db.database.withScope(
        { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
        (tx) =>
          tx.execute(
            sql`insert into dsr_equipment_lines
                    (tenant_id, project_id, section_id, owner_org_id, plant_category, quantity,
                     status)
                  values (${TENANT_A}, ${PROJECT_A1}, ${section.id}, ${ownerOrgId},
                          'truck', 1, 'idle')`,
          ),
      );

    await expect(write(w.consultant.orgId)).rejects.toMatchObject({
      cause: { message: expect.stringContaining('row-level security') as string },
    });
  });

  it('is enough for a report to be sent, with no line of work', async () => {
    await again();
    expect(own().workLines).toEqual([]);
    const stated = read(
      await w.call(
        'PATCH',
        `/daily-reports/${report.id}`,
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 1 }] },
        report.rowVersion,
      ),
    );
    const weathered = read(
      await w.call('PUT', `/daily-reports/${stated.id}/weather`, {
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
      await w.call('POST', `/daily-reports/${report.id}/submit`, undefined, weathered.rowVersion),
    );

    expect(report.status).toBe('submitted');
  });

  it('cannot change once sent, by the route or by the database', async () => {
    const response = await w.call('POST', base(), CRANE);
    const write = w.f.db.postgres.adminPool.query(
      `update dsr_equipment_lines set quantity = 3 where plant_category = 'tower_crane'`,
    );

    expect(response.statusCode, response.body).toBe(422);
    await expect(write).rejects.toThrow(/the section is not open for writing/);
  });
});

/** Winds the clock past the lock day, which only a test may do, and locks the report. */
async function lock(): Promise<void> {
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

describe('a line of equipment in a locked report', () => {
  const amend = (equipment: object) =>
    w.call('POST', `/daily-reports/${report.id}/amendments`, {
      sectionId: own().id,
      reason: 'Read from the wrong sheet',
      equipmentLines: [{ lineId: first().id, ...equipment }],
    });

  beforeAll(async () => {
    await lock();
    w.as(w.engineer);
    await again();
  });

  it('is part of the hash, and corrected beside it', async () => {
    const hash = await storedHash();

    const corrected = read(await amend({ quantity: 1, hoursBreakdown: 6 }));

    expect(corrected.amendments[0]?.changes).toEqual([
      expect.objectContaining({ target: 'equipment_line', field: 'quantity', before: 2, after: 1 }),
      expect.objectContaining({ field: 'hoursBreakdown', before: 12, after: 6 }),
    ]);
    expect(corrected.sections[0]?.equipmentLines[0]?.quantity).toBe(2);
    expect([hash, await storedHash()]).toEqual([corrected.lockedHash, corrected.lockedHash]);
  });

  it('is held to the day of its machines as it stands after the correction', async () => {
    // One machine now, with 4 h working, 2.5 h idle and 6 h broken down.
    const over = await amend({ hoursWorking: 16 });
    const within = await amend({ hoursWorking: 15.5 });

    expect([over.statusCode, within.statusCode], over.body).toEqual([400, 201]);
  });

  it('is corrected only by the company whose line it is', async () => {
    w.as(w.consultant);

    const response = await amend({ quantity: 3 });
    w.as(w.engineer);

    expect(response.statusCode).toBe(403);
  });
});

describe('the most lines of equipment a report takes', () => {
  it('takes the last one and refuses the next', async () => {
    const earlier = report;
    const yesterday = new Date(Date.parse(TODAY) - 86_400_000).toISOString().slice(0, 10);
    report = read(await w.call('PUT', `/daily-reports/by-key/${yesterday}`, {}));
    report = read(await w.call('POST', base(), CRANE));
    await w.f.db.postgres.adminPool.query(
      `insert into dsr_equipment_lines
         (tenant_id, project_id, section_id, owner_org_id, plant_category, quantity, status)
       select tenant_id, project_id, section_id, owner_org_id, plant_category, quantity, status
         from dsr_equipment_lines, generate_series(1, $2) where section_id = $1`,
      [own().id, DSR_LIMITS.equipmentLines - 2],
    );

    const last = await w.call('POST', base(), CRANE);
    const over = await w.call('POST', base(), CRANE);

    expect([last.statusCode, over.statusCode], over.body).toEqual([201, 400]);
    report = earlier;
  });
});
