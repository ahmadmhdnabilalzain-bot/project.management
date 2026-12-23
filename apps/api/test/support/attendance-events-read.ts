import { sql } from 'drizzle-orm';
import { PROJECT_A1, TENANT_A, type ProjectStructureFixture } from './project-structure-fixture.js';

export interface StoredEvent {
  readonly id: string;
  readonly seq: number;
  readonly worker: string | null;
  readonly holder: string | null;
  readonly acting: string | null;
  readonly noStandIn: string | null;
  readonly reason: string | null;
  readonly assurance: string | null;
  readonly grants: string[];
}

/** What the database holds for one device, with its grants as `org:role`. */
export async function storedEvents(
  fixture: ProjectStructureFixture,
  deviceId: string,
): Promise<StoredEvent[]> {
  const { rows } = await fixture.postgres.adminPool.query<StoredEvent>(
    `select e.id, e.device_seq::int as seq, e.worker_id as worker, e.holder_org_id as holder,
       e.acting_org_id as acting, e.no_stand_in_reason as "noStandIn",
       e.unverified_reason as reason, e.assurance,
       array(select g.org_id || ':' || g.grant_role from record_party_grant g
             where g.record_type = 'attendance_event' and g.record_id = e.id
             order by g.grant_role) as grants
     from attendance_event e where e.device_id = $1 order by e.device_seq`,
    [deviceId],
  );
  return rows;
}

/** The events of a device that the database gives one company, asked as the application role. */
export function readableBy(
  fixture: ProjectStructureFixture,
  orgId: string,
  deviceId: string,
): Promise<number[]> {
  return fixture.database.withScope(
    { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
    async (tx) => {
      const found = await tx.execute<{ seq: number }>(
        sql`select device_seq::int as seq from attendance_event where device_id = ${deviceId} order by 1`,
      );
      return found.rows.map((row) => row.seq);
    },
  );
}

/** The SQLSTATE of the refusal of a statement run as the application, or undefined when it ran. */
export async function refusalFor(
  fixture: ProjectStructureFixture,
  orgId: string,
  statement: ReturnType<typeof sql>,
): Promise<string | undefined> {
  try {
    await fixture.database.withScope(
      { tenantId: TENANT_A, projectId: PROJECT_A1, partyOrgId: orgId },
      (tx) => tx.execute(statement),
    );
    return undefined;
  } catch (error) {
    const failure = error as { code?: string; cause?: { code?: string } };
    return failure.cause?.code ?? failure.code;
  }
}
