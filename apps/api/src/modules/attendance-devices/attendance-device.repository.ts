import { and, desc, eq, lt, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../platform/database/tenant-transaction.js';
import {
  attendanceDeviceCredentials,
  attendanceDevices,
  attendanceIngest,
  locationNodes,
  organisations,
  projects,
} from '../../platform/database/schema/index.js';
import type {
  CredentialClass,
  DeviceKind,
  DeviceMode,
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
  readonly mode: DeviceMode;
  readonly credentialClass: CredentialClass;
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

/** What the definer `attendance_resolve_device` tells the verifier before the tenant is known. */
export interface ResolvedDevice {
  readonly tenantId: string;
  readonly projectId: string;
  readonly credentialClass: CredentialClass;
  readonly status: DeviceStatus;
  /** Null when the device has no active credential. */
  readonly credentialId: string | null;
}

/** What the ingest path needs to authenticate one request, read under the device's tenant. */
export interface AuthRecord {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly status: DeviceStatus;
  readonly credentialClass: CredentialClass;
  readonly credentialId: string;
  readonly sealedSecret: Buffer;
  readonly sealingKeyId: string;
}

export interface NewIngestEvent {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly deviceSeq: number;
  readonly batchId: string;
  /** Keyed hash of the event as received (see `payloadHash`). */
  readonly payloadHash: Buffer;
  readonly listState: 'fresh' | 'stale' | null;
  readonly workerRef: string;
  readonly deviceTime: Date;
  readonly receivedAt: Date;
  readonly direction: 'in' | 'out';
  readonly verificationMethod: 'device_verified' | 'card' | 'qr' | 'manual';
  readonly skewSeconds: number;
  readonly skewFlagged: boolean;
  readonly quarantined: boolean;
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
  /** Retires the device's active credential (a lost, stolen or compromised device). */
  abstract revokeActiveCredential(
    tx: TenantTransaction,
    deviceId: string,
    now: Date,
  ): Promise<void>;
  abstract organisationExists(tx: TenantTransaction, organisationId: string): Promise<boolean>;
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
  /** The definer: tenant, project, class, state and credential of a device, from its id alone. Not tenant-scoped. */
  abstract resolveDevice(db: AppDatabase, deviceId: string): Promise<ResolvedDevice | null>;
  abstract findAuthRecord(tx: TenantTransaction, deviceId: string): Promise<AuthRecord | null>;
  /** `SELECT ... FOR UPDATE` on the device row: returns its `last_seq`, or null if it is not visible. */
  abstract lockDeviceForApply(
    tx: TenantTransaction,
    deviceId: string,
  ): Promise<{ readonly lastSeq: number } | null>;
  /** The keyed hash stored for (device, seq), or null when that sequence number is unused. */
  abstract findStoredPayloadHash(
    tx: TenantTransaction,
    deviceId: string,
    deviceSeq: number,
  ): Promise<Buffer | null>;
  abstract setLastSeq(tx: TenantTransaction, deviceId: string, lastSeq: number): Promise<void>;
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
    mode: row.mode as DeviceMode,
    credentialClass: row.credentialClass as CredentialClass,
    lastSeq: row.lastSeq,
    isSimulated: row.isSimulated,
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

  async organisationExists(tx: TenantTransaction, organisationId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(and(eq(organisations.id, organisationId), sql`${organisations.deletedAt} is null`));
    return rows.length > 0;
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
        credentialClass: attendanceDevices.credentialClass,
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
    return row === undefined
      ? null
      : {
          ...row,
          status: row.status as DeviceStatus,
          credentialClass: row.credentialClass as CredentialClass,
        };
  }

  async resolveDevice(db: AppDatabase, deviceId: string): Promise<ResolvedDevice | null> {
    const result = await db.execute<{
      tenant_id: string;
      project_id: string;
      credential_class: string;
      status: string;
      credential_id: string | null;
    }>(sql`select * from attendance_resolve_device(${deviceId}::uuid)`);
    const row = result.rows[0];
    return row === undefined
      ? null
      : {
          tenantId: row.tenant_id,
          projectId: row.project_id,
          credentialClass: row.credential_class as CredentialClass,
          status: row.status as DeviceStatus,
          credentialId: row.credential_id,
        };
  }

  async lockDeviceForApply(
    tx: TenantTransaction,
    deviceId: string,
  ): Promise<{ readonly lastSeq: number } | null> {
    const [row] = await tx
      .select({ lastSeq: attendanceDevices.lastSeq })
      .from(attendanceDevices)
      .where(eq(attendanceDevices.id, deviceId))
      .for('update');
    return row ?? null;
  }

  async findStoredPayloadHash(
    tx: TenantTransaction,
    deviceId: string,
    deviceSeq: number,
  ): Promise<Buffer | null> {
    const [row] = await tx
      .select({ payloadHash: attendanceIngest.payloadHash })
      .from(attendanceIngest)
      .where(
        and(eq(attendanceIngest.deviceId, deviceId), eq(attendanceIngest.deviceSeq, deviceSeq)),
      );
    return row?.payloadHash ?? null;
  }

  async setLastSeq(tx: TenantTransaction, deviceId: string, lastSeq: number): Promise<void> {
    await tx.update(attendanceDevices).set({ lastSeq }).where(eq(attendanceDevices.id, deviceId));
  }

  async insertIngestEvent(tx: TenantTransaction, event: NewIngestEvent): Promise<boolean> {
    // No RETURNING: `pm_app` cannot read event content back. The driver's row count says whether
    // it was stored. The caller holds the device row lock, so (device, seq) cannot race; the bare
    // DO NOTHING is only a backstop on the primary key, the table's one unique constraint.
    const result = await tx.insert(attendanceIngest).values(event).onConflictDoNothing();
    return result.rowCount === 1;
  }
}
