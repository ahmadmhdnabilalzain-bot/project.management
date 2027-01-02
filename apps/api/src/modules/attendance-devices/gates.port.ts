import { and, asc, eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { attendanceDevices } from '../../platform/database/schema/index.js';
import { DrizzleAttendanceDeviceRepository } from './attendance-device.repository.js';
import { overseenOrgIds } from './device-rules.js';

export interface ActiveGate {
  readonly deviceId: string;
  readonly name: string;
  /** Null: no new swipe was ever received from it. */
  readonly lastReceivedAt: Date | null;
  /**
   * The asking company runs it: its own, or of a subcontractor whose devices it runs. Only then may
   * the gate be named to it (the same rule as the device list).
   */
  readonly run: boolean;
}

/** The devices of a project that are meant to be sending now, by name. */
export async function activeGates(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<ActiveGate[]> {
  const parties = await new DrizzleAttendanceDeviceRepository().projectParties(tx, projectId);
  const overseen = overseenOrgIds(parties, orgId);
  const rows = await tx
    .select({
      deviceId: attendanceDevices.id,
      name: attendanceDevices.name,
      lastReceivedAt: attendanceDevices.lastReceivedAt,
      ownerOrgId: attendanceDevices.ownerOrgId,
    })
    .from(attendanceDevices)
    .where(and(eq(attendanceDevices.projectId, projectId), eq(attendanceDevices.status, 'active')))
    .orderBy(asc(attendanceDevices.name), asc(attendanceDevices.id));
  return rows.map(({ ownerOrgId, ...gate }) => ({
    ...gate,
    run: ownerOrgId === orgId || overseen.has(ownerOrgId),
  }));
}
