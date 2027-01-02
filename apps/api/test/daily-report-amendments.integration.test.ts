import { dsrSchema, type Dsr } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lockReport, storedReportHash } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

// A locked report is corrected beside its values (design 03 section 3.2.2, R-4): the locked rows and
// the lock hash never change.

let w: ReportWorld;
const reports = new ReportRepository();

beforeAll(async () => {
  w = await startReportWorld();
});

afterAll(async () => {
  await w.stop();
});

const inOwnerScope = <T>(work: Parameters<typeof w.f.db.database.withScope<T>>[1]) =>
  w.f.db.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
    work,
  );

/** Winds the clock past the lock day, which only a test may do, and locks the report. */
async function lock(report: Dsr): Promise<Dsr> {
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
  const due = {
    tenantId: TENANT_A,
    projectId: PROJECT_A1,
    reportId: report.id,
    ownerOrgId: w.engineer.orgId,
  };
  const deps = { database: w.f.db.database, reports, audit: new AuditWriter() };
  expect(await lockReport(deps, due, new Date())).toBe(true);
  return read(report.id);
}

async function read(reportId: string): Promise<Dsr> {
  const response = await w.call('GET', `/daily-reports/${reportId}`);
  expect(response.statusCode, response.body).toBe(200);
  return dsrSchema.parse(response.json());
}

const amend = (report: Dsr, body: object) =>
  w.call('POST', `/daily-reports/${report.id}/amendments`, body);

const mine = (report: Dsr) => {
  const section = report.sections.find((one) => one.isCompilerSection);
  if (section === undefined) throw new Error('no compiler section');
  return section;
};

const line = (report: Dsr) => {
  const [first] = mine(report).workLines;
  if (first === undefined) throw new Error('no line');
  return first;
};

const storedHash = (reportId: string) =>
  inOwnerScope(async (tx) => {
    const found = await reports.find(tx, PROJECT_A1, { orgId: w.engineer.orgId }, reportId);
    if (found === undefined) throw new Error('no report');
    return storedReportHash(tx, await reports.family(tx, found));
  });

describe('amending a locked report', () => {
  let report: Dsr;

  beforeAll(async () => {
    const sent = await w.sent();
    w.as(w.engineer);
    const early = await amend(sent, {
      sectionId: mine(sent).id,
      reason: 'Too early.',
      section: { summaryText: 'Poured.' },
    });
    expect(early.statusCode, early.body).toBe(422);
    expect(early.json()).toMatchObject({ code: 'DSR_NOT_LOCKED' });
    // The database holds the same rule, whoever writes the row.
    await expect(
      inOwnerScope((tx) =>
        tx.execute(
          sql`insert into dsr_amendments
                (tenant_id, project_id, report_id, section_id, owner_org_id, amendment_no, reason, lang,
                 field_changes)
              values (${TENANT_A}, ${PROJECT_A1}, ${sent.id}, ${mine(sent).id}, ${w.engineer.orgId},
                      1, 'Too early.', 'en', '[]'::jsonb)`,
        ),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('only a locked report is amended') as string },
    });
    report = await lock(sent);
    expect(report.status).toBe('locked');
    expect(report.amendments).toEqual([]);
  });

  it('records what stood before and what stands now, and leaves the locked values', async () => {
    w.as(w.engineer);
    const response = await amend(report, {
      sectionId: mine(report).id,
      reason: 'The quantity was read from the wrong ticket.',
      header: { summaryText: 'Slab poured in two parts.' },
      workLines: [{ lineId: line(report).id, description: 'Slab of zone A, east half.' }],
    });

    expect(response.statusCode, response.body).toBe(201);
    const after = dsrSchema.parse(response.json());
    const [amendment] = after.amendments;
    expect(amendment).toMatchObject({ number: 1, sectionId: mine(report).id });
    expect(amendment?.changes).toEqual([
      {
        target: 'report',
        id: report.id,
        field: 'summaryText',
        before: report.summaryText,
        after: 'Slab poured in two parts.',
      },
      {
        target: 'work_line',
        id: line(report).id,
        field: 'description',
        before: line(report).description,
        after: 'Slab of zone A, east half.',
      },
    ]);
    expect(after.summaryText).toBe(report.summaryText);
    expect(line(after).description).toBe(line(report).description);
    expect(after.lockedHash).toBe(report.lockedHash);
    expect(await storedHash(report.id)).toBe(report.lockedHash);
  });

  it('starts a second correction from what the first one said', async () => {
    w.as(w.engineer);
    const response = await amend(report, {
      sectionId: mine(report).id,
      reason: 'And the west half the same day.',
      header: { summaryText: 'Slab poured whole.' },
    });

    expect(response.statusCode, response.body).toBe(201);
    const [, second] = dsrSchema.parse(response.json()).amendments;
    expect(second).toMatchObject({ number: 2 });
    expect(second?.changes).toMatchObject([{ before: 'Slab poured in two parts.' }]);
  });

  it.each([
    ['nothing differs', { header: { summaryText: 'Slab poured whole.' } }],
    ['a stopped site without its reason', { header: { siteStatus: 'stopped' } }],
    ['a quantity without a unit', { workLines: [{ quantityDone: 4 }] }],
  ])('refuses when %s', async (_case, change) => {
    w.as(w.engineer);
    const response = await amend(report, {
      sectionId: mine(report).id,
      reason: 'Wrong.',
      ...change,
      ...('workLines' in change
        ? { workLines: change.workLines.map((one) => ({ lineId: line(report).id, ...one })) }
        : {}),
    });

    expect(response.statusCode, response.body).toBe(400);
    const [error] = response.json<{ errors: { path: string }[] }>().errors;
    expect(error?.path).toMatch(/^body(\.(header\.stopReason|workLines))?$/);
    expect(await read(report.id)).toMatchObject({ amendments: [{ number: 1 }, { number: 2 }] });
  });

  it('refuses a quantity and a unit that together say a price, also one field at a time', async () => {
    w.as(w.engineer);
    const correct = (fields: object) =>
      amend(report, {
        sectionId: mine(report).id,
        reason: 'Wrong.',
        workLines: [{ lineId: line(report).id, ...fields }],
      });

    const both = await correct({ quantityDone: 5000, uom: 'AED' });
    expect(both.statusCode, both.body).toBe(400);
    const unit = await correct({ quantityDone: 5000, uom: 'm3' });
    expect(unit.statusCode, unit.body).toBe(201);
    const alone = await correct({ uom: 'AED' });
    expect(alone.statusCode, alone.body).toBe(400);
  });

  it('knows no line of another section', async () => {
    w.as(w.engineer);
    const response = await amend(report, {
      sectionId: mine(report).id,
      reason: 'Wrong.',
      workLines: [{ lineId: report.id, description: 'Not mine.' }],
    });

    expect(response.statusCode, response.body).toBe(404);
  });

  it('is refused by the command itself to a company suspended on the project', async () => {
    // A real session is stopped before this, by the guard on every write.
    const status = (value: string) =>
      w.f.db.postgres.adminPool.query(
        `update participants set status = $2 where organisation_id = $1`,
        [w.engineer.orgId, value],
      );
    w.as(w.engineer);
    await status('suspended');
    try {
      const response = await amend(report, {
        sectionId: mine(report).id,
        reason: 'Too late.',
        workLines: [{ lineId: line(report).id, description: 'Changed.' }],
      });

      expect(response.statusCode, response.body).toBe(403);
    } finally {
      await status('active');
    }
  });

  it('is refused to the consultant, who reads it', async () => {
    w.as(w.consultant);
    const response = await amend(report, {
      sectionId: mine(report).id,
      reason: 'Wrong.',
      header: { summaryText: 'Theirs.' },
    });

    expect(response.statusCode, response.body).toBe(403);
    expect((await read(report.id)).amendments).toHaveLength(3);
  });

  it('is never changed or removed, by anyone', async () => {
    const run = (text: string) => w.f.db.adminExec(text, [report.id]);
    await expect(
      run(`update dsr_amendments set reason = 'x' where report_id = $1`),
    ).rejects.toThrow('never changed or removed');
    await expect(run(`delete from dsr_amendments where report_id = $1`)).rejects.toThrow(
      'never changed or removed',
    );
  });

  it('takes a wrong quantity and its unit away, both together', async () => {
    w.as(w.engineer);
    const correct = (quantityDone: number | null, uom: string | null) =>
      amend(report, {
        sectionId: mine(report).id,
        reason: 'Read from the wrong ticket.',
        workLines: [{ lineId: line(report).id, quantityDone, uom }],
      });
    expect((await correct(12, 'm3')).statusCode).toBe(201);

    const cleared = await correct(null, null);

    expect(cleared.statusCode, cleared.body).toBe(201);
    expect(dsrSchema.parse(cleared.json()).amendments.at(-1)?.changes).toMatchObject([
      { field: 'quantityDone', before: 12, after: null },
      { field: 'uom', before: 'm3', after: null },
    ]);
  });
});
