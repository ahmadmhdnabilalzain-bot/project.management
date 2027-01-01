// A company that left the project still has its sent report locked when the time is up, and a
// locked report is never sent back.
import pg from 'pg';
import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Dsr } from '@pm/contracts';
import { dueReports } from '../src/modules/site/reports/report.engine.repository.js';
import { lockReport } from '../src/modules/site/reports/report-lock.js';
import { ReportRepository } from '../src/modules/site/reports/report.repository.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

let w: ReportWorld;
let timer: pg.Pool;
let report: Dsr;

beforeAll(async () => {
  w = await startReportWorld();
  const at = new URL(w.f.db.postgres.adminPool.options.connectionString ?? '');
  [at.username, at.password] = ['pm_timer', 'pm_timer_dev'];
  timer = new pg.Pool({ connectionString: at.toString(), max: 1 });
  report = await w.sent();
  const client = await w.f.db.postgres.adminPool.connect();
  try {
    await client.query('set session_replication_role = replica');
    await client.query(
      `update daily_site_reports set lock_due_at = now() - interval '1 minute' where id = $1`,
      [report.id],
    );
    await client.query(
      `update participants set status = 'removed' where project_id = $1 and organisation_id = $2`,
      [PROJECT_A1, w.engineer.orgId],
    );
    await client.query('reset session_replication_role');
  } finally {
    client.release();
  }
});

afterAll(async () => {
  await timer.end();
  await w.stop();
});

const asRemoved = (statement: SQL) =>
  w.f.db.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: w.engineer.orgId },
    (tx) => tx.execute(statement),
  );

const refused = (words: string) => ({
  cause: { message: expect.stringContaining(words) as string },
});

describe('a report of a company that was removed from the project', () => {
  it('takes no other change from that company', async () => {
    await expect(
      asRemoved(sql`update daily_site_reports set summary_text = 'x' where id = ${report.id}`),
    ).rejects.toMatchObject(refused('writes nothing'));
  });

  it('is listed as due and locked all the same', async () => {
    const [due] = await dueReports(timer, 10);
    expect(due).toMatchObject({ reportId: report.id, tenantId: TENANT_A });
    if (due === undefined) return;

    const deps = {
      database: w.f.db.database,
      reports: new ReportRepository(),
      audit: new AuditWriter(),
    };
    expect(await lockReport(deps, due, new Date())).toBe(true);
    expect(await dueReports(timer, 10)).toEqual([]);
    await expect(
      asRemoved(
        sql`update daily_site_reports set countersigned_at = now() where id = ${report.id}`,
      ),
    ).rejects.toMatchObject(refused('never changes'));
  });
});
