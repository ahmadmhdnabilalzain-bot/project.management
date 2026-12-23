import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EventFilter,
  listEventRows,
} from '../src/modules/attendance-events/attendance-event.repository.js';
import {
  MAIN,
  activeDevice,
  company,
  startAttendanceScene,
} from './support/attendance-events-scene.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/**
 * What a page of events costs under row security: what the database reads for it, not a clock.
 * The main contractor holds 30,000 events; another company holds 3 among them; a third none.
 */
const MANY = 30_000;
const FEW = 'b0000000-0000-4000-8000-000000000006';
const NONE = 'b0000000-0000-4000-8000-000000000007';
const PAGE = 51;

let fixture: ProjectStructureFixture;

/** Events one second apart from the start of 2030, each granted to one company. */
async function bulk(orgId: string, deviceId: string, first: number, count: number, step: number) {
  await fixture.postgres.adminPool.query(`
    begin;
    insert into attendance_event (id, tenant_id, project_id, device_id, device_seq,
      device_owner_org_id, acting_org_id, worker_ref, direction, verification_method,
      device_time, received_at, skew_seconds, verification, unverified_reason)
    select pm_grants.attendance_event_id(t.at), '${TENANT_A}', '${PROJECT_A1}', '${deviceId}',
      ${String(first)} + n, '${orgId}', '${orgId}', 'X', 'in', 'card', t.at, t.at, 0,
      'unverified', 'WORKER_UNMAPPED'
    from generate_series(0, ${String(count - 1)}) n
    cross join lateral (select timestamptz '2030-01-01Z' + n * interval '${String(step)} second' as at) t;
    insert into record_party_grant
      (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
    select tenant_id, project_id, 'attendance_event', id, '${orgId}', 'originator', '${orgId}'
    from attendance_event
    where device_id = '${deviceId}' and device_seq between ${String(first)} and ${String(first + count - 1)};
    commit;`);
}

beforeAll(async () => {
  fixture = await startAttendanceScene();
  await company(FEW, 'enabling_contractor');
  await company(NONE, 'enabling_contractor');
  const gate = await activeDevice();
  await bulk(MAIN, gate.id, 1, MANY, 10);
  await bulk(FEW, gate.id, MANY + 1, 3, 3600);
  await fixture.adminExec('analyze attendance_event');
  await fixture.adminExec('analyze record_party_grant');
}, 180_000);

afterAll(async () => {
  await fixture.postgres.stop();
});

interface PlanNode {
  readonly 'Node Type': string;
  readonly 'Index Name'?: string;
  readonly 'Relation Name'?: string;
  readonly 'Actual Rows': number;
  readonly 'Actual Loops': number;
  readonly 'Rows Removed by Filter'?: number;
  readonly 'Shared Hit Blocks': number;
  readonly 'Shared Read Blocks': number;
  readonly Plans?: readonly PlanNode[];
}

const nodesOf = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(nodesOf)];

async function read(orgId: string, filter: Partial<EventFilter> = {}) {
  return fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
    async (tx) => {
      const page = listEventRows(tx, PROJECT_A1, {
        tenantId: TENANT_A,
        orgId,
        limit: PAGE,
        ...filter,
      });
      const rows = await page;
      const explained = await tx.execute<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
        sql`explain (analyze, buffers, format json) ${page}`,
      );
      const root = explained.rows[0]?.['QUERY PLAN'][0].Plan;
      if (root === undefined) throw new Error('no plan');
      const nodes = nodesOf(root);
      return {
        rows,
        indexes: nodes.map((node) => node['Index Name']),
        blocks: root['Shared Hit Blocks'] + root['Shared Read Blocks'],
        mostRows: Math.max(...nodes.map((node) => node['Actual Rows'])),
        // Rows of events and of grants passed over. The few participants of the project are
        // read whole by the policies, whoever asks.
        filtered: nodes
          .filter((node) =>
            ['attendance_event', 'record_party_grant'].includes(node['Relation Name'] ?? ''),
          )
          .reduce(
            (total, node) => total + (node['Rows Removed by Filter'] ?? 0) * node['Actual Loops'],
            0,
          ),
      };
    },
  );
}

/** Some 12 buffers for each row shown; reading the company's 30,000 grants would take far more. */
const PAGE_BLOCKS = 800;

describe('the cost of a page of attendance events, under row security', () => {
  it.each([
    ['the newest events', {}],
    ['one day', { day: '2030-01-02' }],
  ])('reads a page of 30,000 and no more: %s', async (_name, filter) => {
    const page = await read(MAIN, filter);

    expect(page.rows).toHaveLength(PAGE);
    expect(page.indexes).toContain('record_party_grant_attendance_idx');
    expect(page.mostRows).toBeLessThanOrEqual(PAGE);
    expect(page.filtered).toBe(0);
    expect(page.blocks).toBeLessThan(PAGE_BLOCKS);
  });

  it('starts the next page where the last one ended, newest first', async () => {
    const last = (await read(MAIN)).rows.at(-1);
    if (last === undefined) throw new Error('no first page');
    const next = await read(MAIN, { after: last.id });

    expect(next.rows[0]?.deviceTime.getTime()).toBe(last.deviceTime.getTime() - 10_000);
    expect(next.mostRows).toBeLessThanOrEqual(PAGE);
    expect(next.filtered).toBe(0);
    expect(next.blocks).toBeLessThan(PAGE_BLOCKS);
  });

  it.each([
    ['a company with three events', FEW, 3, 80],
    ['a company with none', NONE, 0, 20],
  ])('costs %s only what it holds', async (_name, orgId, held, blocks) => {
    const page = await read(orgId);

    expect(page.rows).toHaveLength(held);
    expect(page.mostRows).toBeLessThanOrEqual(Math.max(held, 1));
    expect(page.filtered).toBe(0);
    expect(page.blocks).toBeLessThan(blocks);
  });
});
