import { randomUUID } from 'node:crypto';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import {
  HMAC_CREDENTIAL_CLASSES,
  type DeviceReason,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type SecretSealer, SecretSealingError } from '../../platform/crypto/secret-sealer.js';
import type { Clock } from '../../platform/events/clock.js';
import { AttendanceDeviceError, DEVICE_ERROR_REASONS } from './attendance-device.errors.js';
import type { AttendanceDevice, DeviceCaller } from './attendance-device.model.js';
import type { DeviceViewPolicy, LoadedDevice } from './attendance-device.resource.js';
import type { AttendanceDeviceRepository, DeviceChanges } from './attendance-device.repository.js';
import type { EnrolDeviceRequest, ListDevicesQuery } from './attendance-device.contract.js';
import {
  credentialAad,
  encodeDeviceSecret,
  formatDeviceKeyId,
  generateDeviceSecret,
} from './device-credential.js';
import {
  assertCanApprove,
  assertCanResume,
  assertCanRevoke,
  assertCanSuspend,
  enrolFingerprint,
  hasNobodyToManage,
  isActiveOnProject,
  overseenOrgIds,
  retiresCredential,
} from './device-rules.js';

export interface EnrolResult {
  readonly device: AttendanceDevice;
  /** The credential to copy to the device. Null on a replay: the secret is never shown twice. */
  readonly credential: { readonly keyId: string; readonly secret: string } | null;
  readonly created: boolean;
}

export interface DevicePage {
  readonly items: readonly AttendanceDevice[];
  readonly nextCursor: string | null;
}

interface TransitionStep {
  readonly check: (device: AttendanceDevice) => void;
  /** Another organisation's device may only be stopped while that employer is not active. */
  readonly needsActiveEmployer?: boolean;
  readonly changes: (now: Date) => DeviceChanges;
  readonly afterUpdate?: ((tx: TenantTransaction, now: Date) => Promise<void>) | undefined;
}

/** The device registry: enrolment, two-person activation, suspension, resumption and revocation. */
export class AttendanceDeviceService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly repository: AttendanceDeviceRepository,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly sealer: SecretSealer,
    private readonly clock: Clock,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async enrol(
    caller: DeviceCaller,
    projectId: string,
    input: EnrolDeviceRequest,
  ): Promise<EnrolResult> {
    // `partyOrgId` is the acting organisation the database checks before a device write.
    const result = await this.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      async (tx) => {
        await this.assertProject(tx, projectId);
        if (!(await this.repository.locationExists(tx, projectId, input.locationId))) {
          throw new AttendanceDeviceError(
            DEVICE_ERROR_REASONS.locationInvalid,
            'The location does not exist in this project.',
          );
        }
        const ownerOrgId = input.ownerOrganisationId ?? caller.orgId;
        // The policy decided on the caller's own organisation (`projectResource`). Beyond it, only
        // the main contractor may enrol, for an organisation that is on record only on the project.
        const forAnother = ownerOrgId !== caller.orgId;
        const parties = forAnother ? await this.repository.projectParties(tx, projectId) : [];
        if (forAnother && hasNobodyToManage(parties, ownerOrgId)) {
          throw new AttendanceDeviceError(
            DEVICE_ERROR_REASONS.noMainContractor,
            'This project has no main contractor, so no organisation can manage devices for another.',
          );
        }
        const mayEnrolFor =
          overseenOrgIds(parties, caller.orgId).has(ownerOrgId) &&
          isActiveOnProject(parties, ownerOrgId);
        if (
          (forAnother && !mayEnrolFor) ||
          !(await this.repository.organisationExists(tx, ownerOrgId))
        ) {
          throw new AttendanceDeviceError(
            DEVICE_ERROR_REASONS.ownerOrganisationInvalid,
            'The owner organisation does not exist in this tenant.',
          );
        }
        const now = this.clock.now();
        const fingerprint = enrolFingerprint({
          projectId,
          name: input.name,
          kind: input.kind,
          locationId: input.locationId,
          mode: input.mode,
          credentialClass: input.credentialClass,
          ownerOrgId,
        });
        const { device, inserted } = await this.repository.insertDevice(tx, {
          tenantId: caller.tenantId,
          projectId,
          locationId: input.locationId,
          kind: input.kind,
          mode: input.mode,
          credentialClass: input.credentialClass,
          name: input.name,
          ownerOrgId,
          clientId: input.clientId,
          enrolFingerprint: fingerprint,
          enrolledBy: caller.userId,
          createdAt: now,
          updatedAt: now,
        });
        if (!inserted) {
          // Another user's clientId, or the same id with another body, must not reveal that it exists.
          // A null device is one in another project.
          if (device?.enrolledBy !== caller.userId || device.enrolFingerprint !== fingerprint) {
            throw new AttendanceDeviceError(
              DEVICE_ERROR_REASONS.clientIdReused,
              'This clientId was already used for a different request.',
            );
          }
          return { device, credential: null, created: false };
        }
        // Only the HMAC classes carry a device secret in slice 1; the others are registered and wait.
        const credential = HMAC_CREDENTIAL_CLASSES.includes(device.credentialClass)
          ? await this.createCredential(tx, caller.tenantId, device)
          : null;
        await this.record(tx, caller, 'device.enrol_requested', device);
        return { device, credential, created: true };
      },
    );
    if (result.created) {
      this.logger.info(
        { deviceId: result.device.id, projectId, kind: result.device.kind },
        'Attendance device enrolled',
      );
    }
    return result;
  }

  async approve(
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
  ): Promise<AttendanceDevice> {
    return this.transition(caller, projectId, deviceId, ifMatch, 'device.enrol_approved', {
      check: (device) => {
        assertCanApprove(device, caller.userId);
      },
      needsActiveEmployer: true,
      changes: (now) => ({ status: 'active', approvedBy: caller.userId, approvedAt: now }),
    });
  }

  /**
   * Runs inside the caller's transaction, which the idempotency store opens with the acting
   * organisation bound.
   */
  async resumeIn(
    tx: TenantTransaction,
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
  ): Promise<AttendanceDevice> {
    return this.transitionIn(tx, caller, projectId, deviceId, ifMatch, 'device.resumed', {
      check: (device) => {
        assertCanResume(device, caller.userId);
      },
      needsActiveEmployer: true,
      changes: () => ({
        status: 'active',
        suspendedBy: null,
        suspendedAt: null,
        suspendReason: null,
      }),
    });
  }

  async resume(
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
  ): Promise<AttendanceDevice> {
    const resumed = await this.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      (tx) => this.resumeIn(tx, caller, projectId, deviceId, ifMatch),
    );
    this.logChanged(projectId, 'device.resumed', resumed);
    return resumed;
  }

  logChanged(projectId: string, action: string, device: AttendanceDevice): void {
    this.logger.info(
      { deviceId: device.id, projectId, action, status: device.status },
      'Attendance device changed',
    );
  }

  async suspend(
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
    reason: DeviceReason,
  ): Promise<AttendanceDevice> {
    return this.transition(caller, projectId, deviceId, ifMatch, 'device.suspended', {
      check: assertCanSuspend,
      changes: (now) => ({
        status: 'suspended',
        suspendedBy: caller.userId,
        suspendedAt: now,
        suspendReason: reason,
      }),
      afterUpdate: this.retireCredentialFor(reason, deviceId),
    });
  }

  async revoke(
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
    reason: DeviceReason,
  ): Promise<AttendanceDevice> {
    return this.transition(caller, projectId, deviceId, ifMatch, 'device.revoked', {
      check: assertCanRevoke,
      changes: (now) => ({
        status: 'revoked',
        revokedBy: caller.userId,
        revokedAt: now,
        revokeReason: reason,
      }),
      afterUpdate: this.retireCredentialFor(reason, deviceId),
    });
  }

  /**
   * A device that is lost, stolen or compromised cannot post on any route, the quarantine route
   * included. Any other reason keeps the credential, so the device can upload what it buffered
   * once it is resumed, or to the quarantine route once it is revoked.
   */
  private retireCredentialFor(
    reason: DeviceReason,
    deviceId: string,
  ): TransitionStep['afterUpdate'] {
    return retiresCredential(reason)
      ? (tx, now) => this.repository.revokeActiveCredential(tx, deviceId, now)
      : undefined;
  }

  /**
   * The attribute load behind the policy check of the device routes. It is NOT scoped to an
   * organisation: never return its result to a caller. Responses use `view`.
   */
  async get(caller: DeviceCaller, projectId: string, deviceId: string): Promise<LoadedDevice> {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      const device = await this.findDevice(tx, projectId, deviceId);
      return { ...device, parties: await this.repository.projectParties(tx, projectId) };
    });
  }

  /** One device, if the caller may see it. A hidden one is indistinguishable from a missing one. */
  async view(
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    mayView: DeviceViewPolicy,
  ): Promise<AttendanceDevice> {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      const device = await this.findDevice(tx, projectId, deviceId);
      const visible = await this.visibleOwners(tx, caller, projectId, mayView);
      if (!visible.includes(device.ownerOrgId)) {
        throw this.deviceNotFound();
      }
      return device;
    });
  }

  async list(
    caller: DeviceCaller,
    projectId: string,
    query: ListDevicesQuery,
    mayView: DeviceViewPolicy,
  ): Promise<DevicePage> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertProject(tx, projectId);
      const ownerOrgIds = await this.visibleOwners(tx, caller, projectId, mayView);
      // One extra row tells whether another page exists.
      const rows = await this.repository.listDevices(tx, projectId, {
        ownerOrgIds,
        limit: query.limit + 1,
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(after === undefined ? {} : { after }),
      });
      const items = rows.slice(0, query.limit);
      const last = items.at(-1);
      return {
        items,
        nextCursor: rows.length > query.limit && last !== undefined ? encodeCursor(last) : null,
      };
    });
  }

  private async findDevice(
    tx: TenantTransaction,
    projectId: string,
    deviceId: string,
  ): Promise<AttendanceDevice> {
    const device = await this.repository.findDevice(tx, projectId, deviceId);
    if (device === null) {
      throw this.deviceNotFound();
    }
    return device;
  }

  private async overseen(
    tx: TenantTransaction,
    caller: DeviceCaller,
    projectId: string,
  ): Promise<ReadonlySet<string>> {
    return overseenOrgIds(await this.repository.projectParties(tx, projectId), caller.orgId);
  }

  /** The owning organisations whose devices the caller may see: its own and overseen ones. */
  private async visibleOwners(
    tx: TenantTransaction,
    caller: DeviceCaller,
    projectId: string,
    mayView: DeviceViewPolicy,
  ): Promise<string[]> {
    const overseen = await this.overseen(tx, caller, projectId);
    return [caller.orgId, ...overseen].filter((owner) => mayView(owner, owner !== caller.orgId));
  }

  /**
   * Defence in depth behind the route guard: only the owning organisation, or the main contractor
   * of a subcontractor that owns the device, may change it.
   */
  private async assertMayChange(
    tx: TenantTransaction,
    caller: DeviceCaller,
    device: AttendanceDevice,
  ): Promise<void> {
    if (device.ownerOrgId === caller.orgId) {
      return;
    }
    const overseen = await this.overseen(tx, caller, device.projectId);
    if (!overseen.has(device.ownerOrgId)) {
      throw this.deviceNotFound();
    }
  }

  private async transition(
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
    action: string,
    step: TransitionStep,
  ): Promise<AttendanceDevice> {
    const updated = await this.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      (tx) => this.transitionIn(tx, caller, projectId, deviceId, ifMatch, action, step),
    );
    this.logChanged(projectId, action, updated);
    return updated;
  }

  private async transitionIn(
    tx: TenantTransaction,
    caller: DeviceCaller,
    projectId: string,
    deviceId: string,
    ifMatch: number,
    action: string,
    step: TransitionStep,
  ): Promise<AttendanceDevice> {
    const device = await this.findDevice(tx, projectId, deviceId);
    // Before state and version, so a hidden device reveals neither.
    await this.assertMayChange(tx, caller, device);
    step.check(device);
    if (
      step.needsActiveEmployer === true &&
      device.ownerOrgId !== caller.orgId &&
      !device.ownerActive
    ) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.stateInvalid,
        "The device's employer is not active on this project: it can only be suspended or revoked.",
      );
    }
    const now = this.clock.now();
    const next = await this.repository.updateDevice(tx, deviceId, ifMatch, step.changes(now), now);
    if (next === null) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.staleVersion,
        'The device changed since you read it. Read it again and retry.',
      );
    }
    await step.afterUpdate?.(tx, now);
    await this.record(tx, caller, action, next);
    return next;
  }

  private async createCredential(
    tx: TenantTransaction,
    tenantId: string,
    device: AttendanceDevice,
  ): Promise<{ readonly keyId: string; readonly secret: string }> {
    const credentialId = randomUUID();
    const secret = generateDeviceSecret();
    let sealed;
    try {
      sealed = this.sealer.seal(
        secret,
        credentialAad(tenantId, device.projectId, device.id, credentialId),
      );
    } catch (error) {
      if (error instanceof SecretSealingError) {
        throw new AttendanceDeviceError(
          DEVICE_ERROR_REASONS.sealingUnavailable,
          'Device secrets cannot be stored until a sealing key is configured.',
          { cause: error },
        );
      }
      throw error;
    }
    await this.repository.insertCredential(tx, {
      id: credentialId,
      tenantId,
      projectId: device.projectId,
      deviceId: device.id,
      sealedSecret: sealed.bytes,
      sealingKeyId: sealed.keyId,
    });
    return {
      keyId: formatDeviceKeyId(tenantId, device.projectId, device.id),
      secret: encodeDeviceSecret(secret),
    };
  }

  private async assertProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.repository.projectExists(tx, projectId))) {
      throw new AttendanceDeviceError(
        DEVICE_ERROR_REASONS.projectNotFound,
        'The project was not found.',
      );
    }
  }

  private deviceNotFound(): AttendanceDeviceError {
    return new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.deviceNotFound,
      'The device was not found.',
    );
  }

  private async record(
    tx: TenantTransaction,
    caller: DeviceCaller,
    action: string,
    device: AttendanceDevice,
  ): Promise<void> {
    // Identifiers and hashes only (D-14): `after` is hashed by the writer and never stored. It
    // carries both people of a two-person activation, so the hash commits to them.
    // The audit store keeps no organisation column: the hash commits to both organisations, and the
    // log line makes a main contractor's action on another organisation's device searchable.
    if (device.ownerOrgId !== caller.orgId) {
      this.logger.info(
        { action, deviceId: device.id, actingOrgId: caller.orgId, ownerOrgId: device.ownerOrgId },
        'Attendance device managed for a record-only organisation',
      );
    }
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'attendance_device',
      recordId: device.id,
      after: {
        status: device.status,
        rowVersion: device.rowVersion,
        enrolledBy: device.enrolledBy,
        approvedBy: device.approvedBy,
        actingOrgId: caller.orgId,
        ownerOrgId: device.ownerOrgId,
      },
    });
  }
}

const CURSOR_SEPARATOR = '|';

export function encodeCursor(device: Pick<AttendanceDevice, 'createdAt' | 'id'>): string {
  return Buffer.from(`${device.createdAt.toISOString()}${CURSOR_SEPARATOR}${device.id}`).toString(
    'base64url',
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** An invalid cursor is a client error (400), never a database error. */
export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const [iso, id, ...rest] = text.split(CURSOR_SEPARATOR);
  const createdAt = iso === undefined ? new Date(Number.NaN) : new Date(iso);
  if (rest.length > 0 || id === undefined || !UUID.test(id) || Number.isNaN(createdAt.getTime())) {
    throw new AttendanceDeviceError(
      DEVICE_ERROR_REASONS.cursorInvalid,
      'The cursor is not valid. Start again without it.',
    );
  }
  return { createdAt, id };
}
