import { randomBytes } from 'node:crypto';
import { type Mock, vi } from 'vitest';
import type { DeviceCaller } from '../../src/modules/attendance-devices/attendance-device.model.js';
import type { EnrolDeviceRequest } from '../../src/modules/attendance-devices/attendance-device.contract.js';
import { DrizzleAttendanceDeviceRepository } from '../../src/modules/attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../../src/modules/attendance-devices/attendance-device.service.js';
import { AttendanceIngestService } from '../../src/modules/attendance-devices/attendance-ingest.service.js';
import {
  DEVICE_HEADERS,
  computeSignature,
  signingString,
} from '../../src/modules/attendance-devices/ingest-signature.js';
import { FixedWindowRateLimiter } from '../../src/modules/attendance-devices/replay-guards.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../../src/platform/crypto/secret-sealer.js';
import { systemClock } from '../../src/platform/events/clock.js';
import {
  ACTOR,
  PROJECT_A1,
  TENANT_A,
  createNode,
  ctxA,
  provisionProjectStructureFixture,
  type ProjectStructureFixture,
} from './project-structure-fixture.js';

/**
 * One project with a main contractor, two record-only subcontractors, a consultant and a gate that
 * signs real batches. Call `startAttendanceScene()` once per test file.
 */
export const MAIN = 'b0000000-0000-4000-8000-000000000001';
export const SUB = 'b0000000-0000-4000-8000-000000000002';
export const SPECIALIST = 'b0000000-0000-4000-8000-000000000003';
export const CONSULTANT = 'b0000000-0000-4000-8000-000000000004';
const APPROVER = 'b9000000-0000-4000-8000-000000000009';
export const ENROLLER_CALLER: DeviceCaller = { tenantId: TENANT_A, userId: ACTOR, orgId: MAIN };
export const APPROVER_CALLER: DeviceCaller = { ...ENROLLER_CALLER, userId: APPROVER };
export const AS_CONSULTANT: DeviceCaller = { ...ENROLLER_CALLER, orgId: CONSULTANT };
export const CONSULTANT_APPROVER: DeviceCaller = { ...APPROVER_CALLER, orgId: CONSULTANT };

/** Workers by who holds them: the main contractor holds its own and the record-only company's. */
export const WORKERS = {
  main: 'c0000000-0000-4000-8000-000000000001',
  sub: 'c0000000-0000-4000-8000-000000000002',
  specialist: 'c0000000-0000-4000-8000-000000000003',
  consultant: 'c0000000-0000-4000-8000-000000000004',
  ended: 'c0000000-0000-4000-8000-000000000005',
} as const;

/** What the ingest of this scene logged and counted. */
export const ingestLog: Record<'debug' | 'info' | 'warn' | 'error', Mock> = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};
export const ungrantedCounter: { add: Mock } = { add: vi.fn() };

let fixture: ProjectStructureFixture;
let devices: AttendanceDeviceService;
let ingest: AttendanceIngestService;
let location: string;
let counter = 0;
const id = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

export async function company(
  orgId: string,
  partyType: string,
  accessMode: 'user' | 'record_only' = 'user',
): Promise<void> {
  await fixture.adminExec(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4)`,
    [orgId, TENANT_A, `Org ${orgId}`, [partyType]],
  );
  await fixture.adminExec(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, $4, $5, 'active')`,
    [TENANT_A, PROJECT_A1, orgId, partyType, accessMode],
  );
}

export async function onRoster(
  workerId: string,
  holder: string,
  employer: string,
  to: string | null,
  status: 'planned' | 'active' | 'ended' = to === null ? 'active' : 'ended',
) {
  await fixture.adminExec(
    `insert into worker (id, tenant_id, owner_org_id, employer_org_id, full_name)
     values ($1, $2, $3, $4, 'Synthetic Person')`,
    [workerId, TENANT_A, holder, employer],
  );
  await fixture.adminExec(
    `insert into project_person (tenant_id, project_id, owner_org_id, employer_org_id, worker_id,
       trade_id, from_date, to_date, status)
     select $1, $2, $3, $4, $5, t.id, '2020-01-01', $6, $7 from trade t where t.tenant_id = $1 limit 1`,
    [TENANT_A, PROJECT_A1, holder, employer, workerId, to, status],
  );
}

export async function startAttendanceScene(): Promise<ProjectStructureFixture> {
  fixture = await provisionProjectStructureFixture();
  const database = fixture.database;
  await company(MAIN, 'main_contractor');
  await company(SUB, 'domestic_subcontractor', 'record_only');
  await company(SPECIALIST, 'nominated_subcontractor', 'record_only');
  await company(CONSULTANT, 'supervision_consultant');
  await fixture.adminExec(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Approver')`,
    [APPROVER, TENANT_A],
  );
  await fixture.adminExec(
    `insert into trade (tenant_id, code, name_en, name_ar) values ($1, 'mason', 'Mason', 'بنّاء')`,
    [TENANT_A],
  );
  await onRoster(WORKERS.main, MAIN, MAIN, null);
  await onRoster(WORKERS.sub, MAIN, SUB, null);
  await onRoster(WORKERS.specialist, MAIN, SPECIALIST, null);
  await onRoster(WORKERS.consultant, CONSULTANT, CONSULTANT, null);
  await onRoster(WORKERS.ended, MAIN, MAIN, '2020-12-31');
  location = (await createNode(fixture.locations, ctxA, PROJECT_A1, null, 'plot', 'GATE')).id;

  const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const repository = new DrizzleAttendanceDeviceRepository();
  const audit = new AuditWriter();
  const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');
  devices = new AttendanceDeviceService(database, repository, audit, sealer, systemClock, quiet);
  const unlimited = () => new FixedWindowRateLimiter(systemClock, 10_000);
  ingest = new AttendanceIngestService(
    database,
    repository,
    audit,
    sealer,
    systemClock,
    { skewLimitSeconds: 300, maxEventsPerBatch: 100 },
    {
      perAddress: unlimited(),
      beforeAuth: unlimited(),
      perDevice: unlimited(),
      auditThrottle: unlimited(),
    },
    ingestLog,
    ungrantedCounter,
  );
  return fixture;
}

/** The enroller and the approver of a device for another organisation than the main one. */
export const callersOf = (orgId: string): [DeviceCaller, DeviceCaller] => [
  { ...ENROLLER_CALLER, orgId },
  { ...APPROVER_CALLER, orgId },
];

export async function activeDevice(
  caller = ENROLLER_CALLER,
  approver = APPROVER_CALLER,
  overrides: Partial<EnrolDeviceRequest> = {},
) {
  const enrolled = await devices.enrol(caller, PROJECT_A1, {
    clientId: id(),
    name: 'Gate turnstile',
    kind: 'turnstile',
    locationId: location,
    mode: 'unattended',
    credentialClass: 'vendor_hmac',
    ...overrides,
  });
  await devices.approve(approver, PROJECT_A1, enrolled.device.id, 1);
  return {
    id: enrolled.device.id,
    keyId: enrolled.credential?.keyId ?? '',
    secret: Buffer.from(enrolled.credential?.secret ?? '', 'base64url'),
  };
}

type ScenarioDevice = Awaited<ReturnType<typeof activeDevice>>;

/**
 * Revokes a device that was activated by `activeDevice`, so that it posts to quarantine only. Not
 * as lost or stolen, which retires its secret.
 */
export const revoke = (device: ScenarioDevice) =>
  devices.revoke(APPROVER_CALLER, PROJECT_A1, device.id, 2, 'decommissioned');

/** The registry of the scene, for tests that move a device through its states. */
export const registry = (): AttendanceDeviceService => devices;

export function post(
  device: ScenarioDevice,
  events: unknown[],
  route: 'ingest' | 'quarantine' = 'ingest',
  sentAtDeviceTime: string = new Date().toISOString(),
) {
  const body = { batchId: id(), sentAtDeviceTime, events };
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    device.secret,
    signingString({ keyId: device.keyId, timestamp, nonce, body }),
  ).toString('base64url');
  return ingest.ingest({
    route,
    sourceAddress: '203.0.113.7',
    rawBody: Buffer.from(JSON.stringify(body), 'utf8'),
    headers: {
      [DEVICE_HEADERS.keyId]: device.keyId,
      [DEVICE_HEADERS.timestamp]: String(timestamp),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.signature]: signature,
    },
  });
}

export const swipe = (
  deviceSeq: number,
  workerRef: string,
  extra: Record<string, unknown> = {},
) => ({
  deviceSeq,
  workerRef,
  deviceTime: new Date().toISOString(),
  direction: 'in',
  verificationMethod: 'card',
  listState: 'fresh',
  ...extra,
});
