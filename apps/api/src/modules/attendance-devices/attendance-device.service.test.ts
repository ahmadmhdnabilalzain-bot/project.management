import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { InMemoryAttendanceRepository } from '../../../test/support/in-memory-attendance-repository.js';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  AesGcmSecretSealer,
  UnconfiguredSecretSealer,
  type SecretSealer,
} from '../../platform/crypto/secret-sealer.js';
import type { Clock } from '../../platform/events/clock.js';
import { AttendanceDeviceError, DEVICE_ERROR_REASONS } from './attendance-device.errors.js';
import type { DeviceCaller } from './attendance-device.model.js';
import {
  AttendanceDeviceService,
  decodeCursor,
  encodeCursor,
} from './attendance-device.service.js';
import { credentialAad, parseDeviceKeyId } from './device-credential.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const LOCATION = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const ENROLLER: DeviceCaller = {
  tenantId: TENANT,
  userId: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0',
  orgId: 'o1o1o1o1-o1o1-4o1o-8o1o-o1o1o1o1o1o1',
};
const APPROVER: DeviceCaller = { ...ENROLLER, userId: 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0' };
/** The policy half of the visibility rule, open: ownership still limits what is listed. */
const ANY = () => true;
const CLIENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INPUT = {
  clientId: CLIENT_ID,
  name: 'Gate 2 turnstile',
  kind: 'turnstile',
  locationId: LOCATION,
  mode: 'unattended',
  credentialClass: 'vendor_hmac',
} as const;

class FakeClock implements Clock {
  ms = Date.UTC(2026, 11, 7, 5, 0, 0);
  now(): Date {
    return new Date(this.ms);
  }
}

interface Rig {
  readonly service: AttendanceDeviceService;
  readonly repository: InMemoryAttendanceRepository;
  readonly audit: ReturnType<typeof vi.fn>;
  readonly sealer: SecretSealer;
  readonly clock: FakeClock;
}

function rig(
  sealer: SecretSealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1'),
): Rig {
  const repository = new InMemoryAttendanceRepository();
  repository.projects.add(PROJECT);
  repository.organisations.add(ENROLLER.orgId);
  repository.locations.add(LOCATION);
  const audit = vi.fn().mockResolvedValue({ seq: 1, hash: 'h' });
  const clock = new FakeClock();
  const service = new AttendanceDeviceService(
    repository.database(),
    repository,
    createStub<Pick<AuditWriter, 'record'>>({ record: audit }),
    sealer,
    clock,
    { info: vi.fn() },
  );
  return { service, repository, audit, sealer, clock };
}

const reasonOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return error instanceof AttendanceDeviceError ? error.reason : `OTHER:${String(error)}`;
  }
  return undefined;
};

describe('enrolment', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig();
  });

  it('creates a pending device and shows the credential once', async () => {
    const result = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(result.created).toBe(true);
    expect(result.device).toMatchObject({
      status: 'pending',
      ownerOrgId: ENROLLER.orgId,
      enrolledBy: ENROLLER.userId,
      rowVersion: 1,
    });
    expect(parseDeviceKeyId(result.credential?.keyId ?? '')).toEqual({
      tenantId: TENANT,
      projectId: PROJECT,
      deviceId: result.device.id,
    });
    expect(result.device).toMatchObject({
      mode: 'unattended',
      credentialClass: 'vendor_hmac',
      lastSeq: 0,
      isSimulated: false,
    });
    expect(result.credential?.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('stores the secret sealed and bound to its row, never in the clear', async () => {
    const result = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    const [credential] = [...r.repository.credentials.values()];
    expect(credential).toBeDefined();
    const secret = Buffer.from(result.credential?.secret ?? '', 'base64url');
    expect(credential?.sealedSecret.includes(secret)).toBe(false);
    const opened = r.sealer.open(
      { keyId: credential?.sealingKeyId ?? '', bytes: credential?.sealedSecret ?? Buffer.alloc(0) },
      credentialAad(TENANT, PROJECT, result.device.id, credential?.id ?? ''),
    );
    expect(opened.equals(secret)).toBe(true);
  });

  it('writes an enrolment audit event with identifiers only', async () => {
    const result = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(r.audit).toHaveBeenCalledTimes(1);
    expect(r.audit.mock.calls[0]?.[1]).toMatchObject({
      actorType: 'user',
      actorId: ENROLLER.userId,
      action: 'device.enrol_requested',
      recordType: 'attendance_device',
      recordId: result.device.id,
    });
    expect(JSON.stringify(r.audit.mock.calls[0]?.[1])).not.toContain(
      result.credential?.secret ?? 'x',
    );
  });

  it('returns the same device without a secret when the same request is repeated', async () => {
    const first = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    const second = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(second).toMatchObject({ created: false, credential: null });
    expect(second.device.id).toBe(first.device.id);
    expect(r.repository.devices.size).toBe(1);
    expect(r.repository.credentials.size).toBe(1);
    expect(r.audit).toHaveBeenCalledTimes(1);
  });

  it('refuses a repeated clientId with another body, or from another user, as CLIENT_ID_REUSED', async () => {
    await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(await reasonOf(r.service.enrol(ENROLLER, PROJECT, { ...INPUT, name: 'Other' }))).toBe(
      DEVICE_ERROR_REASONS.clientIdReused,
    );
    expect(await reasonOf(r.service.enrol(APPROVER, PROJECT, INPUT))).toBe(
      DEVICE_ERROR_REASONS.clientIdReused,
    );
  });

  it('refuses an unknown project (404) and a location outside it (422)', async () => {
    expect(
      await reasonOf(r.service.enrol(ENROLLER, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', INPUT)),
    ).toBe(DEVICE_ERROR_REASONS.projectNotFound);
    expect(
      await reasonOf(
        r.service.enrol(ENROLLER, PROJECT, {
          ...INPUT,
          locationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        }),
      ),
    ).toBe(DEVICE_ERROR_REASONS.locationInvalid);
  });

  it("takes the mode, the credential class and an owner organisation of the caller's tenant", async () => {
    r.repository.organisations.add('0e0e0e0e-0e0e-40e0-80e0-0e0e0e0e0e0e');

    const result = await r.service.enrol(ENROLLER, PROJECT, {
      ...INPUT,
      mode: 'attended',
      credentialClass: 'managed',
      ownerOrganisationId: ENROLLER.orgId,
    });

    expect(result.device).toMatchObject({
      mode: 'attended',
      credentialClass: 'managed',
      ownerOrgId: ENROLLER.orgId,
    });
    expect(result.credential).not.toBeNull();
  });

  it("refuses an owner organisation other than the caller's own: the policy decided on that one", async () => {
    r.repository.organisations.add('0e0e0e0e-0e0e-40e0-80e0-0e0e0e0e0e0e');

    expect(
      await reasonOf(
        r.service.enrol(ENROLLER, PROJECT, {
          ...INPUT,
          ownerOrganisationId: '0e0e0e0e-0e0e-40e0-80e0-0e0e0e0e0e0e',
        }),
      ),
    ).toBe(DEVICE_ERROR_REASONS.ownerOrganisationInvalid);
  });

  it('refuses an owner organisation outside the tenant as REFERENCE_INVALID', async () => {
    expect(
      await reasonOf(
        r.service.enrol(ENROLLER, PROJECT, {
          ...INPUT,
          ownerOrganisationId: '0f0f0f0f-0f0f-40f0-80f0-0f0f0f0f0f0f',
        }),
      ),
    ).toBe(DEVICE_ERROR_REASONS.ownerOrganisationInvalid);
  });

  it.each(['managed_web', 'vendor_pull'] as const)(
    'registers a %s device without a secret: it cannot ingest until its slice',
    async (credentialClass) => {
      const result = await r.service.enrol(ENROLLER, PROJECT, { ...INPUT, credentialClass });

      expect(result.device.credentialClass).toBe(credentialClass);
      expect(result.credential).toBeNull();
      expect(r.repository.credentials.size).toBe(0);
    },
  );

  it('answers 503 and stores nothing when no sealing key is configured', async () => {
    const noKey = rig(new UnconfiguredSecretSealer());

    expect(await reasonOf(noKey.service.enrol(ENROLLER, PROJECT, INPUT))).toBe(
      DEVICE_ERROR_REASONS.sealingUnavailable,
    );
    expect(noKey.repository.devices.size).toBe(0);
    expect(noKey.audit).not.toHaveBeenCalled();
  });
});

describe('two-person activation', () => {
  it('lets a different user approve and records the approver', async () => {
    const r = rig();
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    const approved = await r.service.approve(APPROVER, PROJECT, device.id, 1);

    expect(approved).toMatchObject({
      status: 'active',
      approvedBy: APPROVER.userId,
      rowVersion: 2,
    });
    expect(r.audit.mock.calls.at(-1)?.[1]).toMatchObject({
      actorId: APPROVER.userId,
      action: 'device.enrol_approved',
    });
  });

  it('refuses the enroller as approver and changes nothing', async () => {
    const r = rig();
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(await reasonOf(r.service.approve(ENROLLER, PROJECT, device.id, 1))).toBe(
      DEVICE_ERROR_REASONS.separationOfDuties,
    );
    expect(r.repository.devices.get(device.id)).toMatchObject({ status: 'pending', rowVersion: 1 });
  });

  it('refuses a stale If-Match with 409 and an unknown device with 404', async () => {
    const r = rig();
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(await reasonOf(r.service.approve(APPROVER, PROJECT, device.id, 5))).toBe(
      DEVICE_ERROR_REASONS.staleVersion,
    );
    expect(
      await reasonOf(
        r.service.approve(APPROVER, PROJECT, 'ffffffff-ffff-4fff-8fff-ffffffffffff', 1),
      ),
    ).toBe(DEVICE_ERROR_REASONS.deviceNotFound);
  });

  it('does not let two approvers both win (the second sees a stale version)', async () => {
    const r = rig();
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);
    const other: DeviceCaller = { ...APPROVER, userId: '99999999-9999-4999-8999-999999999999' };

    const results = await Promise.allSettled([
      r.service.approve(APPROVER, PROJECT, device.id, 1),
      r.service.approve(other, PROJECT, device.id, 1),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(r.repository.devices.get(device.id)?.rowVersion).toBe(2);
  });
});

describe('suspend and revoke', () => {
  async function activeDevice(r: Rig): Promise<string> {
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);
    await r.service.approve(APPROVER, PROJECT, device.id, 1);
    return device.id;
  }

  it('suspends an active device with a reason code, keeping the credential', async () => {
    const r = rig();
    const id = await activeDevice(r);

    const suspended = await r.service.suspend(APPROVER, PROJECT, id, 2, 'investigation');

    expect(suspended).toMatchObject({
      status: 'suspended',
      suspendReason: 'investigation',
      rowVersion: 3,
    });
    expect([...r.repository.credentials.values()][0]?.state).toBe('active');
  });

  it.each(['lost', 'stolen', 'compromised'] as const)(
    'suspending for %s retires the credential, and the device is never resumed',
    async (reason) => {
      const r = rig();
      const id = await activeDevice(r);

      await r.service.suspend(APPROVER, PROJECT, id, 2, reason);

      expect([...r.repository.credentials.values()][0]?.state).toBe('revoked');
      await expect(r.service.resume(ENROLLER, PROJECT, id, 3)).rejects.toMatchObject({
        reason: DEVICE_ERROR_REASONS.stateInvalid,
        message: expect.stringMatching(/revoke it and register the device again/) as string,
      });
      expect(r.repository.devices.get(id)?.status).toBe('suspended');
    },
  );

  it.each(['decommissioned', 'faulty', 'investigation', 'other'] as const)(
    'resumes a device suspended for %s, with the same credential',
    async (reason) => {
      const r = rig();
      const id = await activeDevice(r);
      await r.service.suspend(APPROVER, PROJECT, id, 2, reason);

      const resumed = await r.service.resume(ENROLLER, PROJECT, id, 3);

      expect(resumed.status).toBe('active');
      expect([...r.repository.credentials.values()][0]?.state).toBe('active');
    },
  );

  it.each(['lost', 'stolen', 'compromised'] as const)(
    'revoking for %s also retires the credential: it cannot even use the quarantine route',
    async (reason) => {
      const r = rig();
      const id = await activeDevice(r);

      await r.service.revoke(APPROVER, PROJECT, id, 2, reason);

      expect([...r.repository.credentials.values()][0]?.state).toBe('revoked');
    },
  );

  it('revokes for good but keeps the credential for a decommissioned device, so it can still use the quarantine route', async () => {
    const r = rig();
    const id = await activeDevice(r);

    const revoked = await r.service.revoke(APPROVER, PROJECT, id, 2, 'decommissioned');

    expect(revoked).toMatchObject({ status: 'revoked', revokeReason: 'decommissioned' });
    expect([...r.repository.credentials.values()][0]?.state).toBe('active');
    expect(r.audit.mock.calls.at(-1)?.[1]).toMatchObject({ action: 'device.revoked' });
  });

  it('refuses to approve, suspend or revoke a device in the wrong state', async () => {
    const r = rig();
    const id = await activeDevice(r);
    await r.service.revoke(APPROVER, PROJECT, id, 2, 'stolen');

    expect(await reasonOf(r.service.approve(APPROVER, PROJECT, id, 3))).toBe(
      DEVICE_ERROR_REASONS.stateInvalid,
    );
    expect(await reasonOf(r.service.suspend(APPROVER, PROJECT, id, 3, 'other'))).toBe(
      DEVICE_ERROR_REASONS.stateInvalid,
    );
    expect(await reasonOf(r.service.revoke(APPROVER, PROJECT, id, 3, 'other'))).toBe(
      DEVICE_ERROR_REASONS.stateInvalid,
    );
  });

  it('can revoke a device that was never approved', async () => {
    const r = rig();
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    const revoked = await r.service.revoke(ENROLLER, PROJECT, device.id, 1, 'decommissioned');

    expect(revoked).toMatchObject({ status: 'revoked', approvedBy: null });
  });
});

describe('list and get', () => {
  it('pages with a keyset cursor, newest first, without gaps or repeats', async () => {
    const r = rig();
    for (let index = 1; index <= 5; index += 1) {
      r.clock.ms += 1_000;
      await r.service.enrol(ENROLLER, PROJECT, {
        ...INPUT,
        clientId: `00000000-0000-4000-8000-00000000000${String(index)}`,
        name: `Device ${String(index)}`,
      });
    }

    const first = await r.service.list(ENROLLER, PROJECT, { limit: 2 }, ANY);
    const second = await r.service.list(
      ENROLLER,
      PROJECT,
      {
        limit: 2,
        cursor: first.nextCursor ?? '',
      },
      ANY,
    );
    const third = await r.service.list(
      ENROLLER,
      PROJECT,
      {
        limit: 2,
        cursor: second.nextCursor ?? '',
      },
      ANY,
    );

    expect([...first.items, ...second.items, ...third.items].map((device) => device.name)).toEqual([
      'Device 5',
      'Device 4',
      'Device 3',
      'Device 2',
      'Device 1',
    ]);
    expect(third.nextCursor).toBeNull();
  });

  it('filters by status and 404s a device of another project', async () => {
    const r = rig();
    const { device } = await r.service.enrol(ENROLLER, PROJECT, INPUT);

    expect(
      (await r.service.list(ENROLLER, PROJECT, { limit: 10, status: 'active' }, ANY)).items,
    ).toEqual([]);
    expect(
      (await r.service.list(ENROLLER, PROJECT, { limit: 10, status: 'pending' }, ANY)).items,
    ).toHaveLength(1);
    expect(
      await reasonOf(r.service.get(ENROLLER, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', device.id)),
    ).toBe(DEVICE_ERROR_REASONS.deviceNotFound);
  });
});

describe('cursor', () => {
  it('round-trips and rejects anything else as a client error', () => {
    const cursor = encodeCursor({
      createdAt: new Date('2026-12-07T05:00:00.123Z'),
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    expect(decodeCursor(cursor)).toEqual({
      createdAt: new Date('2026-12-07T05:00:00.123Z'),
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });
    for (const bad of [
      '',
      '!!!',
      Buffer.from('x|y').toString('base64url'),
      Buffer.from('2026-12-07T05:00:00Z|cccccccc-cccc-4ccc-8ccc-cccccccccccc|extra').toString(
        'base64url',
      ),
    ]) {
      expect(() => decodeCursor(bad)).toThrow(AttendanceDeviceError);
    }
  });
});
