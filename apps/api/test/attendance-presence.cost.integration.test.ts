import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lastSwipeIds } from '../src/modules/attendance-events/attendance-event.swipes.js';
import { PresenceReads } from '../src/modules/attendance-presence/index.js';
import { systemClock } from '../src/platform/events/clock.js';
import { CursorSigner } from '../src/platform/http/cursor/signed-cursor.js';
import { MAIN, activeDevice, startAttendanceScene } from './support/attendance-events-scene.js';
import {
  ACTOR,
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/**
 * What the emergency list costs on a large site: 5,000 workers held by one company, each with 20
 * swipes. The last swipe of each is read by index, so the cost grows with the people and not with
 * their history. Counted in buffers, not by a clock.
 */
const WORKERS = 5_000;
const SWIPES = 20;

let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
  const gate = await activeDevice();
  // Swipe n of a worker is `in` when n is odd. The last one is the 20th (`out`), except that every
  // tenth worker stops at the 19th and so has no recorded exit.
  await fixture.postgres.adminPool.query(`
    begin;
    insert into worker (id, tenant_id, owner_org_id, employer_org_id, full_name)
    select ('d0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '${TENANT_A}', '${MAIN}',
      '${MAIN}', 'Synthetic Person'
    from generate_series(1, ${String(WORKERS)}) n;
    insert into project_person (tenant_id, project_id, owner_org_id, employer_org_id, worker_id,
      trade_id, from_date, status)
    select '${TENANT_A}', '${PROJECT_A1}', '${MAIN}', '${MAIN}', w.id,
      (select t.id from trade t where t.tenant_id = '${TENANT_A}' limit 1), '2020-01-01', 'active'
    from worker w where w.id::text like 'd0000000%';
    insert into attendance_event (id, tenant_id, project_id, device_id, device_seq,
      device_owner_org_id, acting_org_id, worker_ref, worker_id, holder_org_id, employer_org_id,
      direction, verification_method, assurance, device_time, received_at, skew_seconds,
      verification)
    select pm_grants.attendance_event_id(t.at), '${TENANT_A}', '${PROJECT_A1}', '${gate.id}',
      (n - 1) * ${String(SWIPES)} + k, '${MAIN}', '${MAIN}', 'X', w.id, '${MAIN}', '${MAIN}',
      case when k % 2 = 1 then 'in' else 'out' end, 'device_verified', 'device_verified', t.at, t.at,
      0, 'verified'
    from generate_series(1, ${String(WORKERS)}) n
    cross join lateral (select ('d0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid as id) w
    cross join generate_series(1, ${String(SWIPES)}) k
    cross join lateral (select timestamptz '2025-01-01Z' + k * interval '12 hour'
      + n * interval '1 second' as at) t
    where not (n % 10 = 0 and k = ${String(SWIPES)});
    insert into record_party_grant
      (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
    select tenant_id, project_id, 'attendance_event', id, '${MAIN}', 'originator', '${MAIN}'
    from attendance_event;
    commit;`);
  for (const table of ['attendance_event', 'record_party_grant', 'project_person', 'worker']) {
    await fixture.adminExec(`analyze ${table}`);
  }
}, 300_000);

afterAll(async () => {
  await fixture.postgres.stop();
});

interface PlanNode {
  readonly 'Index Name'?: string;
  readonly 'Relation Name'?: string;
  readonly 'Actual Loops': number;
  readonly 'Rows Removed by Filter'?: number;
  readonly 'Shared Hit Blocks': number;
  readonly 'Shared Read Blocks': number;
  readonly Plans?: readonly PlanNode[];
}

const nodesOf = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(nodesOf)];

describe('the cost of the emergency list of a large site, under row security', () => {
  it('finds each worker’s last swipe by index, whatever their history', async () => {
    const workerIds = Array.from(
      { length: WORKERS },
      (_, n) => `d0000000-0000-4000-8000-${String(n + 1).padStart(12, '0')}`,
    );
    const plan = await fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: MAIN },
      async (tx) => {
        // As `readLastSwipes` runs it.
        await tx.execute(sql`set local jit = off`);
        const probe = lastSwipeIds({
          tenantId: TENANT_A,
          projectId: PROJECT_A1,
          workerIds,
          before: new Date(),
        });
        const explained = await tx.execute<{
          'QUERY PLAN': [{ Plan: PlanNode }];
        }>(sql`explain (analyze, buffers, format json) ${probe}`);
        return explained.rows[0]?.['QUERY PLAN'][0];
      },
    );
    if (plan === undefined) throw new Error('no plan');
    const nodes = nodesOf(plan.Plan);
    const blocks = plan.Plan['Shared Hit Blocks'] + plan.Plan['Shared Read Blocks'];
    const passedOver = nodes
      .filter((node) => node['Relation Name'] === 'attendance_event')
      .reduce(
        (total, node) => total + (node['Rows Removed by Filter'] ?? 0) * node['Actual Loops'],
        0,
      );
    expect(nodes.map((node) => node['Index Name'])).toContain('attendance_event_worker_idx');
    expect(nodes.map((node) => node['Index Name'])).toContain('attendance_event_waiting_idx');
    // Twenty swipes a worker: a walk through the history would pass over 100,000 rows.
    expect(passedOver).toBe(0);
    expect(blocks).toBeLessThan(WORKERS * 30);
  });

  it('lists the people with no recorded exit, all of them', async () => {
    const reads = new PresenceReads({
      database: fixture.database,
      cursors: new CursorSigner(Buffer.alloc(32, 9), systemClock),
      clock: systemClock,
      onTruncated: () => undefined,
    });
    const muster = await reads.muster(
      { tenantId: TENANT_A, orgId: MAIN, userId: ACTOR },
      PROJECT_A1,
    );

    expect(muster.noExit).toHaveLength(WORKERS / 10);
  });
});
