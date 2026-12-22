import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { RoleId } from '@pm/policy';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { AttachableRecordRegistry } from '../../src/modules/attachments/attachable-record-registry.js';
import { AttachmentRuntime } from '../../src/modules/attachments/attachment.ports.js';
import { AttachmentRepository } from '../../src/modules/attachments/attachment.repository.js';
import { InMemorySessionStore } from '../../src/modules/auth-session/adapters/in-memory-session-store.js';
import { KEY_STORE } from '../../src/platform/crypto/key-store/key-store.js';
import { SESSION_KEY_PROVIDER } from '../../src/modules/auth-session/ports/session-key-provider.port.js';
import { SESSION_STORE } from '../../src/modules/auth-session/ports/session-store.port.js';
import { VirusScanner } from '../../src/modules/attachments/scan/virus-scanner.js';
import type { PrincipalRequest } from '../../src/platform/authz/request-principal.js';
import { Database } from '../../src/platform/database/database.js';
import { IdempotencyService } from '../../src/platform/idempotency/idempotency.service.js';
import { FakeIdempotencyStore, fakeDatabaseOver } from './fake-idempotency.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import {
  FixedRuntime,
  InMemoryAttachmentRepository,
  PROJECT_1,
  principalFor,
  RECORD_ID,
  RECORD_TYPE,
  rfiRegistry,
  ScriptedScanner,
  TENANT_A,
  testConfig,
} from './attachments-fixtures.js';

export const MISSING_ID = '12345678-1234-4234-8234-123456789012';
export const BODY = {
  recordType: RECORD_TYPE,
  recordId: RECORD_ID,
  filename: 'Site plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
};
export const base = (projectId = PROJECT_1) => `/api/v1/projects/${projectId}/attachments`;

export interface TestPrincipal {
  role: RoleId;
  tenantId?: string;
  orgId?: string;
  userId?: string;
  projectId?: string;
  hostTenant?: boolean;
}
/** Test-only authentication: stands in for the session module (ADR-0011) by naming the principal in a header. */
export const as = (principal: TestPrincipal) => ({ 'x-test-principal': JSON.stringify(principal) });
export const engineer = as({ role: 'site_engineer' });

let app: NestFastifyApplication | undefined;
/** Closes the application the last `start()` built; call it from `afterEach`. */
export async function closeApp(): Promise<void> {
  await app?.close();
  app = undefined;
}

export async function start(options: { env?: Record<string, string> } = {}) {
  const config = testConfig(options.env);
  const storage = new InMemoryObjectStorage();
  const scanner = new ScriptedScanner();
  const idempotencyStore = new FakeIdempotencyStore();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    // Sign-in is mandatory outside the local profile and is not exercised here: nothing connects.
    .overrideProvider(SESSION_STORE)
    .useValue(new InMemorySessionStore())
    .overrideProvider(KEY_STORE)
    .useValue({ sessions: null, personData: null })
    .overrideProvider(SESSION_KEY_PROVIDER)
    .useValue({})
    .overrideProvider(Database)
    .useValue({}) // never queried: the repository and the idempotency service are replaced
    .overrideProvider(IdempotencyService)
    .useValue(
      new IdempotencyService(
        fakeDatabaseOver(idempotencyStore),
        { info: () => undefined, warn: () => undefined },
        idempotencyStore,
      ),
    )
    .overrideProvider(ObjectStorage)
    .useValue(storage)
    .overrideProvider(AttachmentRepository)
    .useValue(new InMemoryAttachmentRepository())
    .overrideProvider(AttachmentRuntime)
    .useValue(new FixedRuntime())
    .overrideProvider(VirusScanner)
    .useValue(scanner)
    .overrideProvider(AttachableRecordRegistry)
    .useValue(rfiRegistry())
    .compile();
  const running = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(config),
  );
  await configureHttpApp(running, config);
  running
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const raw = request.headers['x-test-principal'];
      if (typeof raw === 'string') {
        const spec = JSON.parse(raw) as TestPrincipal;
        (request as PrincipalRequest).principal = principalFor(spec.role, {
          ...(spec.tenantId === undefined ? {} : { tenantId: spec.tenantId }),
          ...(spec.orgId === undefined ? {} : { orgId: spec.orgId }),
          ...(spec.userId === undefined ? {} : { userId: spec.userId }),
          ...(spec.projectId === undefined ? {} : { projectId: spec.projectId }),
          ...(spec.hostTenant === undefined ? {} : { hostTenant: spec.hostTenant }),
        });
      }
      done();
    });
  await running.init();
  await running.getHttpAdapter().getInstance().ready();
  app = running;
  return { app: running, storage, scanner, idempotencyStore };
}

export type Running = Awaited<ReturnType<typeof start>>;

export async function createSlot(running: Running, headers: Record<string, string> = engineer) {
  const response = await running.app.inject({
    method: 'POST',
    url: base(),
    headers,
    payload: BODY,
  });
  return {
    response,
    attachment: response.json<{ attachment: { id: string; status: string } }>().attachment,
  };
}

export const pendingKey = (id: string) => `pending/${TENANT_A}/${PROJECT_1}/${id}`;
