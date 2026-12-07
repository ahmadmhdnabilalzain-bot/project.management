import { and, desc, eq, lt, or, sql } from 'drizzle-orm';
import {
  attendanceDeviceCredentials,
  attendanceDevices,
  attendanceIngest,
  locationNodes,
  projects,
} from '../../platform/database/schema/index.js';
import type {
  DeviceKind,
  DeviceReason,
  DeviceStatus,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { AttendanceDevice } from './attendance-device.model.js';

export interface NewDevice {
  readonly tenantId: string;
  readonly projectId: string;
  readonly locationId: string;
  readonly kind: DeviceKind;
  readonly name: string;
  readonly ownerOrgId: string;
  readonly clientId: string;
  readonly enrolFingerprint: string;
  readonly enrolledBy: string;
  /** Set by the service from its clock, in whole milliseconds, so keyset cursors round-trip exactly. */
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewCredential {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly sealedSecret: Buffer;
  readonly sealingKeyId: string;
}

export interface DeviceChanges {
  readonly status: DeviceStatus;
  readonly approvedBy?: string;
  readonly approvedAt?: Date;
  readonly suspendedBy?: string;
  readonly suspendedAt?: Date;
  readonly suspendReason?: DeviceReason;
  readonly revokedBy?: string;
  readonly revokedAt?: Date;
  readonly revokeReason?: DeviceReason;
}

export interface DeviceListPage {
  readonly limit: number;
  readonly status?: DeviceStatus;
  readonly after?: { readonly createdAt: Date; readonly id: string };
}

/** What the ingest path needs to authenticate one request. */
export interface AuthRecord {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly status: DeviceStatus;
  readonly credentialId: string;
  readonly sealedSecret: Buffer;
  readonly sealingKeyId: string;
}

export interface NewIngestEvent {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly deviceSeq: number;
  readonly workerRef: string;
  readonly deviceTime: Date;
  readonly receivedAt: Date;
  readonly direction: 'in' | 'out';
  readonly verificationMethod: 'device_verified' | 'card' | 'qr' | 'manual';
  readonly skewSeconds: number;
  readonly skewFlagged: boolean;
}

/** Storage port: every method runs inside the caller's tenant transaction (RLS). */
export abstract class AttendanceDeviceRepository {
  abstract projectExists(tx: TenantTransaction, projectId: string): Promise<boolean>;
  abstract locationExists(
    tx: TenantTransaction,
    projectId: string,
    locationId: string,
  ): Promise<boolean>;
  /** Inserts, or returns the row an earlier request with the same `clientId` created. */
  abstract insertDevice(
    tx: TenantTransaction,
    device: NewDevice,
  ): Promise<{ readonly device: AttendanceDevice; readonly inserted: boolean }>;
  abstract insertCredential(tx: TenantTransaction, credential: NewCredential): Promise<void>;
  abstract findDevice(
    tx: TenantTransaction,
    projectId: string,
    deviceId: string,
  ): Promise<AttendanceDevice | null>;
  abstract listDevices(
    tx: TenantTransaction,
    projectId: string,
    page: DeviceListPage,
  ): Promise<AttendanceDevice[]>;
  /** Applies `changes` only if the row is still at `expectedRowVersion`; null means it changed. */
  abstract updateDevice(
    tx: TenantTransaction,
    deviceId: string,
    expectedRowVersion: number,
    changes: DeviceChanges,
    now: Date,
  ): Promise<AttendanceDevice | null>;
  abstract revokeActiveCredential(
    tx: TenantTransaction,
    deviceId: string,
    now: Date,
  ): Promise<void>;
  abstract findAuthRecord(tx: TenantTransaction, deviceId: string): Promise<AuthRecord | null>;
  /** True when the event was stored, false when (device, seq) already existed. */
  abstract insertIngestEvent(tx: TenantTransaction, event: NewIngestEvent): Promise<boolean>;
}

type DeviceRow = typeof attendanceDevices.$inferSelect;

function toDevice(row: DeviceRow): AttendanceDevice {
  return {
    id: row.id,
    projectId: row.projectId,
    locationId: row.locationId,
    kind: row.kind as DeviceKind,
    status: row.status as DeviceStatus,
    name: row.name,
    ownerOrgId: row.ownerOrgId,
    clientId: row.clientId,
    enrolFingerprint: row.enrolFingerprint,
    enrolledBy: row.enrolledBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    suspendedAt: row.suspendedAt,
    suspendReason: row.suspendReason as DeviceReason | null,
    revokedAt: row.revokedAt,
    revokeReason: row.revokeReason as DeviceReason | null,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleAttendanceDeviceRepository extends AttendanceDeviceRepository {
  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    // `projects` is under RLS: another tenant's project is invisible, hence "not found".
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  async locationExists(
    tx: TenantTransaction,
    projectId: string,
    locationId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: locationNodes.id })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.id, locationId),
          eq(locationNodes.projectId, projectId),
          sql`${locationNodes.deletedAt} is null`,
        ),
      );
    return rows.length > 0;
  }

  async insertDevice(
    tx: TenantTransaction,
    device: NewDevice,
  ): Promise<{ readonly device: AttendanceDevice; readonly inserted: boolean }> {
    const [created] = await tx
      .insert(attendanceDevices)
      .values(device)
      .onConflictDoNothing({ target: [attendanceDevices.tenantId, attendanceDevices.clientId] })
      .returning();
    if (created !== undefined) {
      return { device: toDevice(created), inserted: true };
    }
    const [existing] = await tx
      .select()
      .from(attendanceDevices)
      .where(
        and(
          eq(attendanceDevices.tenantId, device.tenantId),
          eq(attendanceDevices.clientId, device.clientId),
        ),
      );
    if (existing === undefined) {
      // The conflicting row belongs to a project this transaction cannot see: treat it as a reuse.
      throw new Error('attendance device client id conflict with an invisible row');
    }
    return { device: toDevice(existing), inserted: false };
  }

  async insertCredential(tx: TenantTransaction, credential: NewCredential): Promise<void> {
    await tx.insert(attendanceDeviceCredentials).values(credential);
  }

  async findDevice(
    tx: TenantTransaction,
    projectId: string,
    deviceId: string,
  ): Promise<AttendanceDevice | null> {
    const [row] = await tx
      .select()
      .from(attendanceDevices)
      .where(and(eq(attendanceDevices.id, deviceId), eq(attendanceDevices.projectId, projectId)));
    return row === undefined ? null : toDevice(row);
  }

  async listDevices(
    tx: TenantTransaction,
    projectId: string,
    page: DeviceListPage,
  ): Promise<AttendanceDevice[]> {
    const conditions = [eq(attendanceDevices.projectId, projectId)];
    if (page.status !== undefined) {
      conditions.push(eq(attendanceDevices.status, page.status));
    }
    if (page.after !== undefined) {
      const keyset = or(
        lt(attendanceDevices.createdAt, page.after.createdAt),
        and(
          eq(attendanceDevices.createdAt, page.after.createdAt),
          lt(attendanceDevices.id, page.after.id),
        ),
      );
      if (keyset !== undefined) {
        conditions.push(keyset);
      }
    }
    const rows = await tx
      .select()
      .from(attendanceDevices)
      .where(and(...conditions))
      .orderBy(desc(attendanceDevices.createdAt), desc(attendanceDevices.id))
      .limit(page.limit);
    return rows.map(toDevice);
  }

  async updateDevice(
    tx: TenantTransaction,
    deviceId: string,
    expectedRowVersion: number,
    changes: DeviceChanges,
    now: Date,
  ): Promise<AttendanceDevice | null> {
    const [row] = await tx
      .update(attendanceDevices)
      .set({
        ...changes,
        rowVersion: sql`${attendanceDevices.rowVersion} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(attendanceDevices.id, deviceId),
          eq(attendanceDevices.rowVersion, expectedRowVersion),
        ),
      )
      .returning();
    return row === undefined ? null : toDevice(row);
  }

  async revokeActiveCredential(tx: TenantTransaction, deviceId: string, now: Date): Promise<void> {
    await tx
      .update(attendanceDeviceCredentials)
      .set({ state: 'revoked', revokedAt: now })
      .where(
        and(
          eq(attendanceDeviceCredentials.deviceId, deviceId),
          eq(attendanceDeviceCredentials.state, 'active'),
        ),
      );
  }

  async findAuthRecord(tx: TenantTransaction, deviceId: string): Promise<AuthRecord | null> {
    const [row] = await tx
      .select({
        tenantId: attendanceDevices.tenantId,
        projectId: attendanceDevices.projectId,
        deviceId: attendanceDevices.id,
        status: attendanceDevices.status,
        credentialId: attendanceDeviceCredentials.id,
        sealedSecret: attendanceDeviceCredentials.sealedSecret,
        sealingKeyId: attendanceDeviceCredentials.sealingKeyId,
      })
      .from(attendanceDevices)
      .innerJoin(
        attendanceDeviceCredentials,
        and(
          eq(attendanceDeviceCredentials.tenantId, attendanceDevices.tenantId),
          eq(attendanceDeviceCredentials.deviceId, attendanceDevices.id),
          eq(attendanceDeviceCredentials.state, 'active'),
        ),
      )
      .where(eq(attendanceDevices.id, deviceId));
    return row === undefined ? null : { ...row, status: row.status as DeviceStatus };
  }

  async insertIngestEvent(tx: TenantTransaction, event: NewIngestEvent): Promise<boolean> {
    // No RETURNING: the inbox has no read policy. The driver's row count says whether it was stored.
    // No conflict target either: naming one makes PostgreSQL require SELECT on those columns, a
    // privilege this table must not grant. The primary key (tenant, device, seq) is its only
    // unique constraint, so a bare DO NOTHING skips exactly the duplicates.
    const result = await tx.insert(attendanceIngest).values(event).onConflictDoNothing();
    return result.rowCount === 1;
  }
}
