import { and, eq } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import type { Database } from '../../platform/database/database.js';
import { projectPeople, workers } from '../roster/roster.schema.js';
import { DEMO_WORKERS, seedDemoRoster } from '../roster/index.js';
import type { DeviceCaller } from '../attendance-devices/attendance-device.model.js';
import type { AttendanceDeviceRepository } from '../attendance-devices/attendance-device.repository.js';
import type { AttendanceDeviceService } from '../attendance-devices/attendance-device.service.js';
import { openDeviceSecret } from '../attendance-devices/open-device-secret.js';
import type { SecretSealer } from '../../platform/crypto/secret-sealer.js';
import { DEMO_EMPLOYERS, DEMO_IDS } from './demo-ids.js';
import type { DeviceKey } from './device-client.js';
import { SIMULATED_DEVICES, type SimulatedDevice } from './scenario.js';

export interface ProvisionDependencies {
  readonly database: Pick<Database, 'withTenant' | 'withScope'>;
  readonly devices: Pick<AttendanceDeviceService, 'enrol' | 'approve'>;
  readonly repository: Pick<AttendanceDeviceRepository, 'findAuthRecord'>;
  readonly sealer: SecretSealer;
  readonly logger: Pick<PinoLogger, 'error'>;
}

export interface Provisioned {
  readonly keys: Readonly<Record<SimulatedDevice['key'], DeviceKey>>;
  /** The platform's handle of each demo worker, in the order of `DEMO_WORKERS`. */
  readonly workerRefs: readonly string[];
}

const caller = (userId: string): DeviceCaller => ({
  tenantId: DEMO_IDS.tenantId,
  userId,
  orgId: DEMO_IDS.mainContractorOrgId,
});

/**
 * Puts the demo's workers and its two gates in place, through the same services and policies a
 * person's action goes through. Running it again changes nothing.
 */
export async function provisionDemoAttendance(
  deps: ProvisionDependencies,
  today: string,
): Promise<Provisioned> {
  await seedDemoRoster(deps.database, {
    tenantId: DEMO_IDS.tenantId,
    projectId: DEMO_IDS.projectId,
    mainContractorOrgId: DEMO_IDS.mainContractorOrgId,
    organisationIds: DEMO_EMPLOYERS,
    fromDate: today,
  });
  return {
    keys: {
      turnstile: await provisionDevice(deps, SIMULATED_DEVICES.turnstile),
      kiosk: await provisionDevice(deps, SIMULATED_DEVICES.kiosk),
    },
    workerRefs: await workerRefs(deps.database),
  };
}

async function provisionDevice(
  deps: ProvisionDependencies,
  simulated: SimulatedDevice,
): Promise<DeviceKey> {
  const { tenantId, projectId, enrollerUserId, approverUserId } = DEMO_IDS;
  const { device } = await deps.devices.enrol(
    caller(enrollerUserId),
    projectId,
    {
      clientId: simulated.clientId,
      name: simulated.name,
      kind: simulated.kind,
      locationId: DEMO_IDS.gateLocationId,
      mode: 'unattended',
      credentialClass: simulated.credentialClass,
    },
    { simulated: true },
  );
  if (device.status === 'pending') {
    await deps.devices.approve(caller(approverUserId), projectId, device.id, device.rowVersion);
  }
  // The secret is shown once at enrolment, so a restarted simulator reads the sealed one.
  const record = await deps.database.withScope(
    { tenantId, projectId, partyOrgId: DEMO_IDS.mainContractorOrgId },
    (tx) => deps.repository.findAuthRecord(tx, device.id),
  );
  if (!record?.credential) {
    // A visitor revoked it. It stays revoked: what it still sends is quarantined, as designed.
    return { tenantId, projectId, deviceId: device.id, secret: new Uint8Array() };
  }
  const secret = openDeviceSecret(deps.sealer, deps.logger, record, record.credential);
  return { tenantId, projectId, deviceId: device.id, secret };
}

/** Each demo company's workers are held by one organisation, so each holder is asked for its own. */
async function workerRefs(database: ProvisionDependencies['database']): Promise<string[]> {
  const byName = new Map<string, string>();
  for (const partyOrgId of new Set(DEMO_EMPLOYERS.values())) {
    const held = await database.withScope(
      { tenantId: DEMO_IDS.tenantId, projectId: DEMO_IDS.projectId, partyOrgId },
      (tx) =>
        tx
          .select({ id: workers.id, fullName: workers.fullName })
          .from(workers)
          .innerJoin(
            projectPeople,
            and(
              eq(projectPeople.tenantId, workers.tenantId),
              eq(projectPeople.workerId, workers.id),
            ),
          )
          .where(
            and(eq(projectPeople.projectId, DEMO_IDS.projectId), eq(workers.isSynthetic, true)),
          ),
    );
    held.forEach((worker) => byName.set(worker.fullName, worker.id));
  }
  return DEMO_WORKERS.map(([, , name]) => {
    const id = byName.get(name);
    if (id === undefined) throw new Error(`Demo attendance: a demo worker is missing: ${name}`);
    return id;
  });
}
