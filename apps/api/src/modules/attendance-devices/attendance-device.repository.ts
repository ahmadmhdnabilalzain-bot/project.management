import type { AccessMode, PartyType } from '@pm/contracts';
import { and, desc, eq, getTableColumns, inArray, lt, or, sql } from 'drizzle-orm';
import {
  attendanceDeviceCredentials,
  attendanceDevices,
  attendanceIngest,
  attendanceIngestRejected,
  locationNodes,
  organisations,
  participants,
  projects,
} from '../../platform/database/schema/index.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type {
  CredentialClass,
  DeviceKind,
  DeviceMode,
  DeviceReason,
  DeviceStatus,
  RejectedScanCode,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { AttendanceDevice } from './attendance-device.model.js';
import type { ProjectParty } from './device-rules.js';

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
  /** Set by the service from its clock. */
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
  /** Null clears the suspension, when a device is resumed. */
  readonly suspendedBy?: string | null;
  readonly suspendedAt?: Date | null;
  readonly suspendReason?: DeviceReason | null;
  readonly revokedBy?: string;
  readonly revokedAt?: Date;
  readonly revokeReason?: DeviceReason;
}

export type ListedDevice = AttendanceDevice & { readonly cursorAt: string };

export interface DeviceListPage {
  /** Only devices of these organisations: hidden rows never reach a page or a cursor. */
  readonly ownerOrgIds: readonly string[];
  readonly limit: number;
  readonly status?: DeviceStatus;
  readonly after?: InstantPosition | undefined;
}

/** What the ingest path needs to authenticate one request, read under the claimed tenant (RLS). */
export interface AuthRecord {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly status: DeviceStatus;
  readonly credentialClass: CredentialClass;
  /** The owning organisation has an active participation on the project. */
  readonly ownerActive: boolean;
  readonly lastSeq: number;
  /** Null for a registered device with no active credential (never issued one, or retired). */
  readonly credential: {
    readonly id: string;
    readonly sealedSecret: Buffer;
    readonly sealingKeyId: string;
  } | null;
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
  /** The event is later than the time its batch was sent. */
  readonly timeAfterSend: boolean;
  readonly quarantined: boolean;
  /** Stored as evidence although the device's employer was not active on the project. */
  readonly employerInactive: boolean;
}

/** A scan the platform refused: kept beside the inbox, never turned into an event. */
export interface NewRejectedScan {
  readonly tenantId: string;
  readonly projectId: string;
  readonly deviceId: string;
  readonly deviceSeq: number;
  readonly payloadHash: Buffer;
  readonly rejectionCode: RejectedScanCode;
  readonly workerRef: string;
  /** As the device wrote it: it may name a date that does not exist. */
  readonly deviceTimeAsSent: string;
  readonly direction: 'in' | 'out';
  readonly verificationMethod: NewIngestEvent['verificationMethod'];
  readonly listState: NewIngestEvent['listState'];
  readonly receivedAt: Date;
}

export type DeviceInsert =
  | { readonly device: AttendanceDevice; readonly inserted: true }
  | { readonly device: AttendanceDevice | null; readonly inserted: false };

/** Storage port: every method runs inside the caller's tenant transaction (RLS). */
export abstract class AttendanceDeviceRepository {
  abstract projectExists(tx: TenantTransaction, projectId: string): Promise<boolean>;
  abstract locationExists(
    tx: TenantTransaction,
    projectId: string,
    locationId: string,
  ): Promise<boolean>;
  /**
   * Inserts, or reports the earlier request with the same `clientId`: its row, or null when that
   * row is in a project this transaction cannot see.
   */
  abstract insertDevice(tx: TenantTransaction, device: NewDevice): Promise<DeviceInsert>;
  /** Every participation on the project, in any status. */
  abstract projectParties(tx: TenantTransaction, projectId: string): Promise<ProjectParty[]>;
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
  ): Promise<ListedDevice[]>;
  /** Applies `changes` only if the row is still at `expectedRowVersion`; null means it changed. */
  abstract updateDevice(
    tx: TenantTransaction,
    deviceId: string,
    expectedRowVersion: number,
    changes: DeviceChanges,
    now: Date,
  ): Promise<AttendanceDevice | null>;
  abstract findAuthRecord(tx: TenantTransaction, deviceId: string): Promise<AuthRecord | null>;
  /** `SELECT ... FOR UPDATE` on the device row, or null if it is not visible. */
  abstract lockDeviceForApply(
    tx: TenantTransaction,
    deviceId: string,
  ): Promise<{ readonly lastSeq: number; readonly status: DeviceStatus } | null>;
  abstract countRejected(tx: TenantTransaction, deviceId: string): Promise<number>;
  /** Whether this payload of (device, seq) is kept already. */
  abstract hasRejected(tx: TenantTransaction, scan: NewRejectedScan): Promise<boolean>;
  /** True when stored, false when this payload of (device, seq) was kept before. */
  abstract insertRejected(tx: TenantTransaction, scan: NewRejectedScan): Promise<boolean>;
  /** The keyed hash stored for (device, seq), or null when that sequence number is unused. */
  abstract findStoredPayloadHash(
    tx: TenantTransaction,
    deviceId: string,
    deviceSeq: number,
  ): Promise<Buffer | null>;
  /** Notes a batch with new swipes: when it arrived, and the highest sequence number so far. */
  abstract noteBatch(
    tx: TenantTransaction,
    deviceId: string,
    batch: { readonly lastSeq: number; readonly receivedAt: Date },
  ): Promise<void>;
  /** True when the event was stored, false when (device, seq) already existed. */
  /** The server holds everything this device had at `receivedAt`. Never moves the time back. */
  abstract markUpToDate(tx: TenantTransaction, deviceId: string, receivedAt: Date): Promise<void>;

  abstract insertIngestEvent(tx: TenantTransaction, event: NewIngestEvent): Promise<boolean>;
  /**
   * Makes the attendance event of a stored inbox row, with its grants, in this transaction. False
   * when the event is stored with no grant: no company may read it.
   */
  abstract recordEvent(
    tx: TenantTransaction,
    deviceId: string,
    deviceSeq: number,
  ): Promise<boolean>;
}

type DeviceRow = typeof attendanceDevices.$inferSelect & {
  readonly ownerActive: boolean;
  readonly rejectedScans: number;
};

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
    ownerActive: row.ownerActive,
    rejectedScans: row.rejectedScans,
    clientId: row.clientId,
    enrolFingerprint: row.enrolFingerprint,
    enrolledBy: row.enrolledBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    suspendedBy: row.suspendedBy,
    suspendedAt: row.suspendedAt,
    suspendReason: row.suspendReason as DeviceReason | null,
    revokedAt: row.revokedAt,
    revokeReason: row.revokeReason as DeviceReason | null,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Whether the device's owner is active on its project. Qualified by hand: it correlates a subquery. */
const OWNER_ACTIVE = sql<boolean>`exists (select 1 from participants p
  where p.tenant_id = attendance_devices.tenant_id and p.project_id = attendance_devices.project_id
    and p.organisation_id = attendance_devices.owner_org_id
    and p.status = 'active' and p.deleted_at is null)`;

/** Scans of the device the platform refused and kept. Qualified by hand, as above. */
const REJECTED_SCANS = sql<number>`(select count(*)::int from attendance_ingest_rejected r
  where r.tenant_id = attendance_devices.tenant_id and r.device_id = attendance_devices.id)`;

const DEVICE_COLUMNS = {
  ...getTableColumns(attendanceDevices),
  ownerActive: OWNER_ACTIVE,
  rejectedScans: REJECTED_SCANS,
};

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

  async insertDevice(tx: TenantTransaction, device: NewDevice): Promise<DeviceInsert> {
    const [created] = await tx
      .insert(attendanceDevices)
      .values(device)
      .onConflictDoNothing({ target: [attendanceDevices.tenantId, attendanceDevices.clientId] })
      .returning(DEVICE_COLUMNS);
    if (created !== undefined) {
      return { device: toDevice(created), inserted: true };
    }
    const [existing] = await tx
      .select(DEVICE_COLUMNS)
      .from(attendanceDevices)
      .where(
        and(
          eq(attendanceDevices.tenantId, device.tenantId),
          eq(attendanceDevices.clientId, device.clientId),
        ),
      );
    // The key is tenant-wide but reads are project-scoped: the conflicting row may be hidden.
    return { device: existing === undefined ? null : toDevice(existing), inserted: false };
  }

  async projectParties(tx: TenantTransaction, projectId: string): Promise<ProjectParty[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        accessMode: participants.accessMode,
        active: sql<boolean>`${participants.status} = 'active' and ${participants.deletedAt} is null`,
      })
      .from(participants)
      .where(eq(participants.projectId, projectId));
    // The CHECK on the column keeps it to the catalogue.
    return rows.map((row) => ({
      ...row,
      partyType: row.partyType as PartyType,
      accessMode: row.accessMode as AccessMode,
    }));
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
      .select(DEVICE_COLUMNS)
      .from(attendanceDevices)
      .where(and(eq(attendanceDevices.id, deviceId), eq(attendanceDevices.projectId, projectId)));
    return row === undefined ? null : toDevice(row);
  }

  async listDevices(
    tx: TenantTransaction,
    projectId: string,
    page: DeviceListPage,
  ): Promise<ListedDevice[]> {
    const conditions = [
      eq(attendanceDevices.projectId, projectId),
      inArray(attendanceDevices.ownerOrgId, [...page.ownerOrgIds]),
    ];
    if (page.status !== undefined) {
      conditions.push(eq(attendanceDevices.status, page.status));
    }
    if (page.after !== undefined) {
      const keyset = or(
        sql`${attendanceDevices.createdAt} < ${page.after.at}::timestamptz`,
        and(
          sql`${attendanceDevices.createdAt} = ${page.after.at}::timestamptz`,
          lt(attendanceDevices.id, page.after.id),
        ),
      );
      if (keyset !== undefined) {
        conditions.push(keyset);
      }
    }
    const rows = await tx
      .select({ ...DEVICE_COLUMNS, cursorAt: exactInstant(attendanceDevices.createdAt) })
      .from(attendanceDevices)
      .where(and(...conditions))
      .orderBy(desc(attendanceDevices.createdAt), desc(attendanceDevices.id))
      .limit(page.limit);
    return rows.map(({ cursorAt, ...row }) => ({ ...toDevice(row), cursorAt }));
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
      .returning(DEVICE_COLUMNS);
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
        ownerActive: OWNER_ACTIVE,
        lastSeq: attendanceDevices.lastSeq,
        credentialId: attendanceDeviceCredentials.id,
        sealedSecret: attendanceDeviceCredentials.sealedSecret,
        sealingKeyId: attendanceDeviceCredentials.sealingKeyId,
      })
      .from(attendanceDevices)
      .leftJoin(
        attendanceDeviceCredentials,
        and(
          eq(attendanceDeviceCredentials.tenantId, attendanceDevices.tenantId),
          eq(attendanceDeviceCredentials.deviceId, attendanceDevices.id),
          eq(attendanceDeviceCredentials.state, 'active'),
        ),
      )
      .where(eq(attendanceDevices.id, deviceId));
    if (row === undefined) {
      return null;
    }
    const { credentialId, sealedSecret, sealingKeyId, ...device } = row;
    return {
      ...device,
      status: row.status as DeviceStatus,
      credentialClass: row.credentialClass as CredentialClass,
      credential:
        credentialId === null || sealedSecret === null || sealingKeyId === null
          ? null
          : { id: credentialId, sealedSecret, sealingKeyId },
    };
  }

  async lockDeviceForApply(
    tx: TenantTransaction,
    deviceId: string,
  ): Promise<{ readonly lastSeq: number; readonly status: DeviceStatus } | null> {
    const [row] = await tx
      .select({ lastSeq: attendanceDevices.lastSeq, status: attendanceDevices.status })
      .from(attendanceDevices)
      .where(eq(attendanceDevices.id, deviceId))
      .for('update');
    return row === undefined ? null : { lastSeq: row.lastSeq, status: row.status as DeviceStatus };
  }

  async countRejected(tx: TenantTransaction, deviceId: string): Promise<number> {
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(attendanceIngestRejected)
      .where(eq(attendanceIngestRejected.deviceId, deviceId));
    return row?.count ?? 0;
  }

  async hasRejected(tx: TenantTransaction, scan: NewRejectedScan): Promise<boolean> {
    const rows = await tx
      .select({ deviceSeq: attendanceIngestRejected.deviceSeq })
      .from(attendanceIngestRejected)
      .where(
        and(
          eq(attendanceIngestRejected.deviceId, scan.deviceId),
          eq(attendanceIngestRejected.deviceSeq, scan.deviceSeq),
          eq(attendanceIngestRejected.payloadHash, scan.payloadHash),
        ),
      );
    return rows.length > 0;
  }

  async insertRejected(tx: TenantTransaction, scan: NewRejectedScan): Promise<boolean> {
    // No RETURNING and a bare DO NOTHING, as for the inbox: the content cannot be read back.
    const result = await tx.insert(attendanceIngestRejected).values(scan).onConflictDoNothing();
    return result.rowCount === 1;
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

  async noteBatch(
    tx: TenantTransaction,
    deviceId: string,
    { lastSeq, receivedAt }: { readonly lastSeq: number; readonly receivedAt: Date },
  ): Promise<void> {
    await tx
      .update(attendanceDevices)
      .set({ lastSeq, lastReceivedAt: receivedAt })
      .where(eq(attendanceDevices.id, deviceId));
  }

  /** The server holds everything this device had at `receivedAt`. Never moves the time back. */
  async markUpToDate(tx: TenantTransaction, deviceId: string, receivedAt: Date): Promise<void> {
    await tx
      .update(attendanceDevices)
      .set({
        lastReceivedAt: sql`greatest(${attendanceDevices.lastReceivedAt}, ${receivedAt.toISOString()}::timestamptz)`,
      })
      .where(eq(attendanceDevices.id, deviceId));
  }

  async insertIngestEvent(tx: TenantTransaction, event: NewIngestEvent): Promise<boolean> {
    // No RETURNING: `pm_app` cannot read event content back. The driver's row count says whether
    // it was stored. The caller holds the device row lock, so (device, seq) cannot race; the bare
    // DO NOTHING is only a backstop on the primary key, the table's one unique constraint.
    const result = await tx.insert(attendanceIngest).values(event).onConflictDoNothing();
    return result.rowCount === 1;
  }

  async recordEvent(tx: TenantTransaction, deviceId: string, deviceSeq: number): Promise<boolean> {
    const { rows } = await tx.execute<{ granted: boolean | null }>(
      sql`select pm_grants.record_attendance_event(${deviceId}::uuid, ${deviceSeq}::bigint) as granted`,
    );
    return rows[0]?.granted !== false;
  }
}
