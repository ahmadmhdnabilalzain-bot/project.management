// The notes of a section (design 03 section 3.1, `dsr_notes`): words with a kind and a place.
import { randomUUID } from 'node:crypto';
import { type Dsr, dsrSchema, DSR_NOTE_LIMITS } from '@pm/contracts';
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
const base = () => `/dsr-sections/${own().id}/notes`;
const again = async () => {
  report = read(await w.call('GET', `/daily-reports/${report.id}`));
};
const first = () => {
  const [one] = own().notes;
  if (one === undefined) throw new Error('no note');
  return one;
};

const NOTE = { kind: 'safety', text: 'Edge protection missing on level three.' };

describe('a note', () => {
  it('is added once for one client id, with its place', async () => {
    const request = { ...NOTE, clientId: randomUUID(), locationId: w.f.towerA };

    const added = await w.call('POST', base(), request);
    const replayed = await w.call('POST', base(), request);
    report = read(replayed);

    expect([added.statusCode, replayed.statusCode]).toEqual([201, 200]);
    expect(own().notes).toEqual([expect.objectContaining({ ...request, lang: 'en' })]);
  });

  it.each([
    ['a place of no project', { locationId: randomUUID() }, 400],
    ['a kind that is none of the four', { kind: 'incident' }, 400],
    ['an amount of money', { text: 'Fined AED 900.' }, 422],
  ])('is refused with %s', async (_what, wrong, status) => {
    const response = await w.call('POST', base(), { ...NOTE, ...wrong });

    expect(response.statusCode, response.body).toBe(status);
  });

  it('is written under its own company only, which the database holds', async () => {
    const section = own();
    const write = w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      (tx) =>
        tx.execute(
          sql`insert into dsr_notes
                  (tenant_id, project_id, section_id, owner_org_id, kind, text, lang)
                values (${TENANT_A}, ${PROJECT_A1}, ${section.id}, ${w.consultant.orgId}, 'general',
                        'x', 'en')`,
        ),
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining('row-level security') as string },
    });
  });

  it.each([
    ['empty', '  '],
    ['longer than a text may be', 'x'.repeat(4001)],
  ])('is not held by the database %s', async (_what, words) => {
    const write = w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
      (tx) =>
        tx.execute(
          sql`insert into dsr_notes
                  (tenant_id, project_id, section_id, owner_org_id, kind, text, lang)
                values (${TENANT_A}, ${PROJECT_A1}, ${own().id}, ${w.engineer.orgId}, 'general',
                        ${words}, 'en')`,
        ),
    );

    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining('dsr_notes_text_text') as string },
    });
  });

  it('is changed by its own company only, which the database holds', async () => {
    const changed = await w.f.db.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.consultant.orgId },
      (tx) => tx.execute(sql`update dsr_notes set text = 'Theirs now.' where id = ${first().id}`),
    );

    expect(changed.rowCount).toBe(0);
  });

  it('is rewritten and removed on the version read', async () => {
    report = read(await w.call('POST', base(), { kind: 'access', text: 'Gate two closed.' }));
    const held = (kind: string) => {
      const found = own().notes.find((one) => one.kind === kind);
      if (found === undefined) throw new Error(`no ${kind} note`);
      return found;
    };
    const [safety, other] = [held('safety'), held('access')];
    const path = `${base()}/${safety.id}`;
    const changed = { kind: 'quality', text: 'Cube samples taken.' };

    const stale = await w.call('PUT', path, changed, 9);
    report = read(await w.call('PUT', path, changed, safety.rowVersion));
    const updated = held('quality');
    report = read(await w.call('DELETE', `${base()}/${other.id}`, undefined, other.rowVersion));

    expect(stale.statusCode).toBe(409);
    expect(updated).toMatchObject({ text: changed.text, locationId: null, rowVersion: 2 });
    expect(own().notes.map((one) => one.kind)).toEqual(['quality']);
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

describe('a note in a locked report', () => {
  const amend = (change: object) =>
    w.call('POST', `/daily-reports/${report.id}/amendments`, {
      sectionId: own().id,
      reason: 'Read from the wrong sheet',
      notes: [{ noteId: first().id, ...change }],
    });

  beforeAll(async () => {
    await sendAndLock();
    await again();
  });

  it('cannot change itself, whoever writes the row', async () => {
    const write = w.f.db.postgres.adminPool.query(
      `update dsr_notes set text = 'y' where deleted_at is null`,
    );

    await expect(write).rejects.toThrow(/the section is not open for writing/);
  });

  it('is part of the hash, and corrected beside it', async () => {
    const hash = await storedHash();

    const corrected = read(await amend({ text: 'Cube samples taken at noon.' }));

    expect(corrected.amendments[0]?.changes).toEqual([
      expect.objectContaining({ target: 'note', field: 'text', before: 'Cube samples taken.' }),
    ]);
    expect(corrected.sections[0]?.notes[0]?.text).toBe('Cube samples taken.');
    expect([hash, await storedHash()]).toEqual([corrected.lockedHash, corrected.lockedHash]);
  });

  it('is refused a correction that holds an amount', async () => {
    const response = await amend({ text: 'Cost AED 900.' });

    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
  });

  it('is corrected only by the company whose it is', async () => {
    w.as(w.consultant);
    const response = await amend({ kind: 'general' });
    w.as(w.engineer);

    expect(response.statusCode).toBe(403);
  });
});

describe('the most notes a report takes', () => {
  it('takes the last one and refuses the next', async () => {
    const yesterday = new Date(Date.parse(TODAY) - 86_400_000).toISOString().slice(0, 10);
    report = read(await w.call('PUT', `/daily-reports/by-key/${yesterday}`, {}));
    report = read(await w.call('POST', base(), NOTE));
    await w.f.db.postgres.adminPool.query(
      `insert into dsr_notes (tenant_id, project_id, section_id, owner_org_id, kind, text, lang)
       select tenant_id, project_id, section_id, owner_org_id, 'general', 'x', 'en'
         from dsr_notes, generate_series(1, $2) where section_id = $1`,
      [own().id, DSR_NOTE_LIMITS.perReport - 2],
    );

    const last = await w.call('POST', base(), NOTE);
    const over = await w.call('POST', base(), NOTE);

    expect([last.statusCode, over.statusCode], over.body).toEqual([201, 400]);
  });
});
