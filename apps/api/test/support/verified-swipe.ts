import type { Pool } from 'pg';

export interface VerifiedSwipe {
  readonly tenantId: string;
  readonly projectId: string;
  readonly holderOrgId: string;
  readonly workerId: string;
  readonly direction: 'in' | 'out';
  readonly at: Date | string;
  /** When the server got it; by default the moment of the swipe. */
  readonly receivedAt?: Date | string;
}

/**
 * One verified swipe with the holder's grant, written by a superuser past the API, so that a test can
 * choose the instant it was received. Use it only to set up counts, never to prove a write path.
 */
export async function insertVerifiedSwipe(pool: Pool, swipe: VerifiedSwipe): Promise<void> {
  const { tenantId, projectId, holderOrgId, workerId, direction, at } = swipe;
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    const { rows } = await client.query<{ id: string }>(
      `insert into attendance_event (id, tenant_id, project_id, worker_ref, worker_id,
         holder_org_id, employer_org_id, direction, verification_method, device_time, received_at,
         skew_seconds, verification, entry_reason, entered_by)
       values (pm_grants.attendance_event_id($6), $1, $2, $4::text, $4::uuid, $3, $3, $5, 'manual',
         $6, $7, 0, 'verified', 'FORGOT_TO_SWIPE', $4::uuid)
       returning id`,
      [tenantId, projectId, holderOrgId, workerId, direction, at, swipe.receivedAt ?? at],
    );
    await client.query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       values ($1, $2, 'attendance_event', $3, $4, 'originator', $4)`,
      [tenantId, projectId, rows[0]?.id, holderOrgId],
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
