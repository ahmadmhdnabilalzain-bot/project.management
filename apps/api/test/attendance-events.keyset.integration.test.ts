import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listEventRows } from '../src/modules/attendance-events/attendance-event.repository.js';
import { MAIN, startAttendanceScene } from './support/attendance-events-scene.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('the next page of attendance events, under row security', () => {
  it('starts in the time index at the last event shown, and does not filter its way there', async () => {
    const plan = await fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: MAIN },
      async (tx) => {
        // An empty table would be read whole whatever the query says.
        await tx.execute(sql`set local enable_seqscan = off`);
        await tx.execute(sql`set local enable_bitmapscan = off`);
        const page = listEventRows(tx, PROJECT_A1, {
          limit: 50,
          after: {
            deviceTime: new Date('2026-01-01T00:00:00.000Z'),
            id: '00000000-0000-4000-8000-000000000001',
          },
        });
        const result = await tx.execute<{ 'QUERY PLAN': string }>(sql`explain (costs off) ${page}`);
        return result.rows.map((row) => row['QUERY PLAN']).join('\n');
      },
    );

    expect(plan).toContain('attendance_event_time_idx');
    expect(plan).toMatch(/Index Cond:.*device_time <=/);
  });
});
