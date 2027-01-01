import { and, asc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { attendanceDevices } from '../../platform/database/schema/index.js';

export interface ActiveGate {
  readonly deviceId: string;
  readonly name: string;
  /** Null: nothing was ever received from it. */
  readonly lastReceivedAt: Date | null;
}

/** The devices of a project that are meant to be sending now, by name. */
export function activeGates(tx: TenantTransaction, projectId: string): Promise<ActiveGate[]> {
  return tx
    .select({
      deviceId: attendanceDevices.id,
      name: attendanceDevices.name,
      lastReceivedAt: attendanceDevices.lastReceivedAt,
    })
    .from(attendanceDevices)
    .where(and(eq(attendanceDevices.projectId, projectId), eq(attendanceDevices.status, 'active')))
    .orderBy(asc(attendanceDevices.name), asc(attendanceDevices.id));
}
