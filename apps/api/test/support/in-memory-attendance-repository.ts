import type { ProjectParty } from '../../src/modules/attendance-devices/device-rules.js';
import type { AttendanceDevice } from '../../src/modules/attendance-devices/attendance-device.model.js';
import {
  AttendanceDeviceRepository,
  type AuthRecord,
  type DeviceChanges,
  type DeviceInsert,
  type DeviceListPage,
  type ListedDevice,
  type NewCredential,
  type NewDevice,
  type NewIngestEvent,
  type NewRejectedScan,
} from '../../src/modules/attendance-devices/attendance-device.repository.js';
import type { DeviceStatus } from '../../src/platform/database/schema/index.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { createStub } from './create-stub.js';

interface Snapshot {
  devices: Map<string, AttendanceDevice>;
  credentials: Map<string, NewCredential & { state: 'active' | 'revoked' }>;
  ingest: Map<string, NewIngestEvent>;
  lastSeq: Map<string, number>;
}

const rejectedKey = (scan: NewRejectedScan): string =>
  `${scan.deviceId}:${String(scan.deviceSeq)}:${scan.payloadHash.toString('hex')}`;

/**
 * An in-memory `AttendanceDeviceRepository` for unit tests: same unique keys and the same
 * row-version rule as the database, so service tests exercise the real decisions. It ignores the
 * transaction; `database()` below rolls its state back when the callback throws.
 */
export class InMemoryAttendanceRepository extends AttendanceDeviceRepository {
  devices = new Map<string, AttendanceDevice>();
  credentials = new Map<string, NewCredential & { state: 'active' | 'revoked' }>();
  ingest = new Map<string, NewIngestEvent>();
  projects = new Set<string>();
  locations = new Set<string>();
  organisations = new Set<string>();
  /** Active participants of the project. */
  parties: ProjectParty[] = [];
  /** What the locked read says, when a change committed after the first read. */
  lockedStatus: DeviceStatus | undefined;
  /** The row lock: `last_seq` per device. */
  lastSeq = new Map<string, number>();
  /** `AttendanceDevice` carries no tenant: kept here for devices that have no credential. */
  private readonly tenants = new Map<string, string>();
  private nextId = 1;

  snapshot(): Snapshot {
    return {
      lastSeq: new Map(this.lastSeq),
      devices: new Map(this.devices),
      credentials: new Map(this.credentials),
      ingest: new Map(this.ingest),
    };
  }

  restore(snapshot: Snapshot): void {
    this.devices = snapshot.devices;
    this.credentials = snapshot.credentials;
    this.ingest = snapshot.ingest;
    this.lastSeq = snapshot.lastSeq;
  }

  projectExists(_tx: TenantTransaction, projectId: string): Promise<boolean> {
    return Promise.resolve(this.projects.has(projectId));
  }

  locationExists(_tx: TenantTransaction, _projectId: string, locationId: string): Promise<boolean> {
    return Promise.resolve(this.locations.has(locationId));
  }

  projectParties(): Promise<ProjectParty[]> {
    return Promise.resolve(this.parties);
  }

  insertDevice(_tx: TenantTransaction, input: NewDevice): Promise<DeviceInsert> {
    for (const device of this.devices.values()) {
      if (device.clientId === input.clientId) {
        // As under RLS: a row of another project is not readable.
        const visible = device.projectId === input.projectId ? device : null;
        return Promise.resolve({ device: visible, inserted: false });
      }
    }
    const id = `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, '0')}`;
    const device: AttendanceDevice = {
      id,
      projectId: input.projectId,
      locationId: input.locationId,
      kind: input.kind,
      status: 'pending',
      ownerActive: true,
      rejectedScans: 0,
      mode: input.mode,
      credentialClass: input.credentialClass,
      lastSeq: 0,
      isSimulated: false,
      name: input.name,
      ownerOrgId: input.ownerOrgId,
      clientId: input.clientId,
      enrolFingerprint: input.enrolFingerprint,
      enrolledBy: input.enrolledBy,
      approvedBy: null,
      approvedAt: null,
      suspendedBy: null,
      suspendedAt: null,
      suspendReason: null,
      revokedAt: null,
      revokeReason: null,
      rowVersion: 1,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    };
    this.devices.set(id, device);
    this.tenants.set(id, input.tenantId);
    return Promise.resolve({ device, inserted: true });
  }

  insertCredential(_tx: TenantTransaction, credential: NewCredential): Promise<void> {
    this.credentials.set(credential.id, { ...credential, state: 'active' });
    return Promise.resolve();
  }

  findDevice(
    _tx: TenantTransaction,
    projectId: string,
    deviceId: string,
  ): Promise<AttendanceDevice | null> {
    const device = this.devices.get(deviceId);
    return Promise.resolve(device?.projectId === projectId ? device : null);
  }

  listDevices(
    _tx: TenantTransaction,
    projectId: string,
    page: DeviceListPage,
  ): Promise<ListedDevice[]> {
    const rows = [...this.devices.values()]
      .filter((device) => device.projectId === projectId)
      .filter((device) => page.ownerOrgIds.includes(device.ownerOrgId))
      .filter((device) => page.status === undefined || device.status === page.status)
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      .filter((device) => {
        const after = page.after;
        if (after === undefined) {
          return true;
        }
        const t = device.createdAt.getTime();
        const at = new Date(after.at).getTime();
        return t < at || (t === at && device.id < after.id);
      });
    return Promise.resolve(
      rows.slice(0, page.limit).map((device) => ({
        ...device,
        cursorAt: device.createdAt.toISOString().replace('Z', '000Z'),
      })),
    );
  }

  updateDevice(
    _tx: TenantTransaction,
    deviceId: string,
    expectedRowVersion: number,
    changes: DeviceChanges,
    now: Date,
  ): Promise<AttendanceDevice | null> {
    const device = this.devices.get(deviceId);
    if (device?.rowVersion !== expectedRowVersion) {
      return Promise.resolve(null);
    }
    const next: AttendanceDevice = {
      ...device,
      status: changes.status,
      approvedBy: changes.approvedBy ?? device.approvedBy,
      approvedAt: changes.approvedAt ?? device.approvedAt,
      // Null clears a suspension; only an absent change keeps the old value.
      suspendedBy: changes.suspendedBy === undefined ? device.suspendedBy : changes.suspendedBy,
      suspendedAt: changes.suspendedAt === undefined ? device.suspendedAt : changes.suspendedAt,
      suspendReason:
        changes.suspendReason === undefined ? device.suspendReason : changes.suspendReason,
      revokedAt: changes.revokedAt ?? device.revokedAt,
      revokeReason: changes.revokeReason ?? device.revokeReason,
      rowVersion: device.rowVersion + 1,
      updatedAt: now,
    };
    this.devices.set(deviceId, next);
    return Promise.resolve(next);
  }

  revokeActiveCredential(_tx: TenantTransaction, deviceId: string): Promise<void> {
    for (const [id, credential] of this.credentials) {
      if (credential.deviceId === deviceId && credential.state === 'active') {
        this.credentials.set(id, { ...credential, state: 'revoked' });
      }
    }
    return Promise.resolve();
  }

  findAuthRecord(_tx: TenantTransaction, deviceId: string): Promise<AuthRecord | null> {
    const device = this.devices.get(deviceId);
    const credential = [...this.credentials.values()].find(
      (candidate) => candidate.deviceId === deviceId && candidate.state === 'active',
    );
    if (device === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      tenantId: this.tenants.get(deviceId) ?? '',
      projectId: device.projectId,
      deviceId,
      status: device.status,
      credentialClass: device.credentialClass,
      ownerActive: device.ownerActive,
      lastSeq: device.lastSeq,
      credential:
        credential === undefined
          ? null
          : {
              id: credential.id,
              sealedSecret: credential.sealedSecret,
              sealingKeyId: credential.sealingKeyId,
            },
    });
  }

  organisationExists(_tx: TenantTransaction, organisationId: string): Promise<boolean> {
    return Promise.resolve(this.organisations.has(organisationId));
  }

  lockDeviceForApply(
    _tx: TenantTransaction,
    deviceId: string,
  ): Promise<{ readonly lastSeq: number; readonly status: DeviceStatus } | null> {
    const device = this.devices.get(deviceId);
    return Promise.resolve(
      device === undefined
        ? null
        : {
            lastSeq: this.lastSeq.get(deviceId) ?? 0,
            status: this.lockedStatus ?? device.status,
          },
    );
  }

  findStoredPayloadHash(
    _tx: TenantTransaction,
    deviceId: string,
    deviceSeq: number,
  ): Promise<Buffer | null> {
    return Promise.resolve(
      this.ingest.get(`${deviceId}:${String(deviceSeq)}`)?.payloadHash ?? null,
    );
  }

  noteBatch(
    _tx: TenantTransaction,
    deviceId: string,
    { lastSeq }: { readonly lastSeq: number; readonly receivedAt: Date },
  ): Promise<void> {
    this.lastSeq.set(deviceId, lastSeq);
    return Promise.resolve();
  }

  /** The stored rows that were turned into events, as `device:seq`. */
  readonly recorded: string[] = [];

  recordEvent(_tx: TenantTransaction, deviceId: string, deviceSeq: number): Promise<boolean> {
    this.recorded.push(`${deviceId}:${String(deviceSeq)}`);
    return Promise.resolve(true);
  }

  readonly rejectedScans = new Map<string, NewRejectedScan>();

  countRejected(_tx: TenantTransaction, deviceId: string): Promise<number> {
    const kept = [...this.rejectedScans.values()].filter((scan) => scan.deviceId === deviceId);
    return Promise.resolve(kept.length);
  }

  hasRejected(_tx: TenantTransaction, scan: NewRejectedScan): Promise<boolean> {
    return Promise.resolve(this.rejectedScans.has(rejectedKey(scan)));
  }

  insertRejected(_tx: TenantTransaction, scan: NewRejectedScan): Promise<boolean> {
    const key = rejectedKey(scan);
    if (this.rejectedScans.has(key)) {
      return Promise.resolve(false);
    }
    this.rejectedScans.set(key, scan);
    return Promise.resolve(true);
  }

  readonly heardFrom = new Map<string, Date>();

  markUpToDate(_tx: TenantTransaction, deviceId: string, receivedAt: Date): Promise<void> {
    this.heardFrom.set(deviceId, receivedAt);
    return Promise.resolve();
  }

  insertIngestEvent(_tx: TenantTransaction, event: NewIngestEvent): Promise<boolean> {
    const key = `${event.deviceId}:${String(event.deviceSeq)}`;
    if (this.ingest.has(key)) {
      return Promise.resolve(false);
    }
    this.ingest.set(key, event);
    return Promise.resolve(true);
  }

  /** Transactions run one after the other, like writers serialised by a row lock. */
  private queue: Promise<unknown> = Promise.resolve();

  database(): {
    withScope: <T>(
      scope: { tenantId: string; projectId?: string },
      fn: (tx: TenantTransaction) => Promise<T>,
    ) => Promise<T>;
  } {
    return {
      withScope: <T>(
        _scope: { tenantId: string; projectId?: string },
        fn: (tx: TenantTransaction) => Promise<T>,
      ): Promise<T> => {
        const run = async (): Promise<T> => {
          const before = this.snapshot();
          try {
            return await fn(createStub<TenantTransaction>({}));
          } catch (error) {
            this.restore(before);
            throw error;
          }
        };
        const result = this.queue.then(run, run);
        this.queue = result.catch(() => undefined);
        return result;
      },
    };
  }
}
