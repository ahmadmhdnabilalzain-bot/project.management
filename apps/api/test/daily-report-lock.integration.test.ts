import { dsrSchema, type Dsr } from '@pm/contracts';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dueReports } from '../src/modules/site/reports/report.engine.repository.js';
import { lockReport, storedReportHash } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

// The lock of a daily report (design 03 section 3.2.2): found with the timer login, locked as
// pm_app in the compiler's scope, and never changed again.

let w: ReportWorld;
let timer: pg.Pool;
let report: Dsr;
const reports = new ReportRepository();

beforeAll(async () => {
  w = await startReportWorld();
  const at = new URL(w.f.db.postgres.adminPool.options.connectionString ?? '');
  [at.username, at.password] = ['pm_timer', 'pm_timer_dev'];
  timer = new pg.Pool({ connectionString: at.toString(), max: 1 });
  report = await w.sent();
});

afterAll(async () => {
  await timer.end();
  await w.stop();
});

const deps = () => ({ database: w.f.db.database, reports, audit: new AuditWriter() });
const due = () => ({
  tenantId: TENANT_A,
  projectId: PROJECT_A1,
  reportId: report.id,
  ownerOrgId: w.engineer.orgId,
});

/** Time passes: the triggers are for the application, not for a test that winds the clock. */
async function makeDue(): Promise<void> {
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
}

const inOwnerScope = <T>(work: Parameters<typeof w.f.db.database.withScope<T>>[1]) =>
  w.f.db.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
    work,
  );

describe('the lock', () => {
  it('leaves a report alone before its time', async () => {
    expect(await dueReports(timer, 10)).toEqual([]);
    expect(await lockReport(deps(), due(), new Date())).toBe(false);
    await expect(
      inOwnerScope((tx) =>
        tx.execute(
          sql`update daily_site_reports set status = 'locked', locked_at = now(),
              locked_hash = ${'0'.repeat(64)} where id = ${report.id}`,
        ),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('when its time is up') as string },
    });
  });

  it('lets the timer login read what is due and nothing else of a report', async () => {
    await makeDue();

    expect(await dueReports(timer, 10)).toEqual([due()]);
    await expect(timer.query('select ref from daily_site_reports')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('locks once, with a hash that the stored rows give again', async () => {
    const first = await lockReport(deps(), due(), new Date());
    const second = await lockReport(deps(), due(), new Date());

    expect([first, second]).toEqual([true, false]);
    w.as(w.manager);
    const locked = dsrSchema.parse((await w.call('GET', `/daily-reports/${report.id}`)).json());
    expect(locked).toMatchObject({ status: 'locked', countersignedAt: null });
    expect(locked.lockedHash).toMatch(/^[0-9a-f]{64}$/);
    const again = await inOwnerScope(async (tx) => {
      const found = await reports.find(tx, PROJECT_A1, { orgId: w.engineer.orgId }, report.id);
      if (found === undefined) throw new Error('The report is gone.');
      return storedReportHash(tx, await reports.family(tx, found));
    });
    expect(again).toBe(locked.lockedHash);
  });

  it('never changes a locked report, but takes the late counter-signature', async () => {
    w.as(w.manager);
    const refused = await w.call('PATCH', `/daily-reports/${report.id}`, { lang: 'ar' }, 9);
    await expect(
      inOwnerScope((tx) =>
        tx.execute(sql`update daily_site_reports set summary_text = 'x' where id = ${report.id}`),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringContaining('never changes') as string },
    });

    const before = dsrSchema.parse((await w.call('GET', `/daily-reports/${report.id}`)).json());
    await w.countersign(report.id);
    const after = dsrSchema.parse((await w.call('GET', `/daily-reports/${report.id}`)).json());

    expect(refused.statusCode).toBeGreaterThanOrEqual(400);
    expect(after.status).toBe('locked');
    expect(after.countersignedAt).not.toBeNull();
    expect(after.lockedHash).toBe(before.lockedHash);
  });
});
