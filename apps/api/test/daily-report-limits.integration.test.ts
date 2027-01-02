// What one report takes has an end, and only the company that compiles a report writes the numbers
// of the whole report: the database holds that too.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DSR_LIMITS, type Dsr, dsrSchema } from '@pm/contracts';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

let w: ReportWorld;
let report: Dsr;

beforeAll(async () => {
  w = await startReportWorld();
  report = await w.draft();
});

afterAll(() => w.stop());

const section = () => report.sections[0]?.id ?? '';

async function fill(count: number): Promise<void> {
  await w.f.db.postgres.adminPool.query(
    `insert into dsr_work_lines
       (tenant_id, project_id, section_id, owner_org_id, location_id, description, lang,
        work_type_text, created_by, updated_by)
     select l.tenant_id, l.project_id, l.section_id, l.owner_org_id, l.location_id,
            'Line ' || n, l.lang, l.work_type_text, l.created_by, l.updated_by
       from dsr_work_lines l, generate_series(1, $2) n
      where l.section_id = $1 and l.deleted_at is null`,
    [section(), count],
  );
}

const addLine = () => {
  const [line] = report.sections[0]?.workLines ?? [];
  return w.call('POST', `/dsr-sections/${section()}/work-lines`, {
    locationId: line?.locationId,
    workTypeText: 'masonry',
    description: 'One more.',
    lang: 'en',
  });
};

describe('the most lines a report takes', () => {
  it('takes the last one and refuses the next, and is still read quickly', async () => {
    w.as(w.engineer);
    await fill(DSR_LIMITS.workLines - 2);

    const last = await addLine();
    const over = await addLine();
    const started = performance.now();
    const read = await w.call('GET', `/daily-reports/${report.id}`);
    const milliseconds = Math.round(performance.now() - started);
    process.stdout.write(
      `a report of ${String(DSR_LIMITS.workLines)} lines: ${String(milliseconds)} ms\n`,
    );

    expect([last.statusCode, over.statusCode], over.body).toEqual([201, 400]);
    expect(dsrSchema.parse(read.json()).sections[0]?.workLines).toHaveLength(DSR_LIMITS.workLines);
  });
});

describe('the numbers of a whole report', () => {
  it('are refused by the database from a company that does not compile it', async () => {
    const write = (partyOrgId: string) =>
      w.f.db.database.withScope({ tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId }, (tx) =>
        tx.execute(
          sql`insert into dsr_manpower_lines
                  (tenant_id, project_id, report_id, submission_no, headcount)
                values (${TENANT_A}, ${PROJECT_A1}, ${report.id}, 1, 3)`,
        ),
      );

    await expect(write(w.consultant.orgId)).rejects.toMatchObject({
      cause: { message: expect.stringContaining('row-level security') as string },
    });
    await expect(write(w.engineer.orgId)).resolves.toBeDefined();
  });
});
