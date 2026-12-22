import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { problemDetailsSchema } from '@pm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AttachmentCompletionBusyError,
  AttachmentCompletionCapacityError,
} from '../src/modules/attachments/attachment.errors.js';
import { AttachmentService } from '../src/modules/attachments/attachment.service.js';
import { AppModule } from '../src/app.module.js';
import { PolicyGuard } from '../src/platform/authz/policy.guard.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import {
  AttachmentAccessPolicy,
  AttachmentCallerResolver,
  AttachmentRuntime,
} from '../src/modules/attachments/attachment.ports.js';
import type { DomainError } from '../src/platform/errors/domain-error.js';
import { AttachmentRepository } from '../src/modules/attachments/attachment.repository.js';
import { InMemorySessionStore } from '../src/modules/auth-session/adapters/in-memory-session-store.js';
import { SESSION_KEY_PROVIDER } from '../src/modules/auth-session/ports/session-key-provider.port.js';
import { KEY_STORE } from '../src/platform/crypto/key-store/key-store.js';
import { SESSION_STORE } from '../src/modules/auth-session/ports/session-store.port.js';
import { Database } from '../src/platform/database/database.js';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import {
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  StubPolicy,
  testConfig,
  UPLOADED_SHA256,
} from './support/attachments-fixtures.js';

const MISSING_ID = '12345678-1234-4234-8234-123456789012';
const BODY = {
  recordType: 'rfi',
  recordId: RECORD_ID,
  filename: 'Site plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
};

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(options: { wired: boolean; env?: Record<string, string> }) {
  const config = testConfig(options.env);
  const storage = new InMemoryObjectStorage();
  const policy = new StubPolicy();
  let builder = Test.createTestingModule({ imports: [AppModule.register(config)] })
    // Sign-in is mandatory outside the local profile, but this suite does not exercise it: the
    // auth module's store and key provider are replaced so nothing connects or refuses to start.
    .overrideProvider(SESSION_STORE)
    .useValue(new InMemorySessionStore())
    .overrideProvider(KEY_STORE)
    .useValue({ sessions: null, personData: null })
    .overrideProvider(SESSION_KEY_PROVIDER)
    .useValue({})
    .overrideProvider(Database)
    .useValue({}) // never queried: the repository is replaced or the route is refused first
    .overrideProvider(ObjectStorage)
    .useValue(storage);
  if (options.wired) {
    builder = builder
      // The global guard needs a principal and a catalogue permission, neither of which exists yet
      // for attachments; the policy wiring slice replaces this override with real principals.
      .overrideProvider(PolicyGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(AttachmentRepository)
      .useValue(new InMemoryAttachmentRepository())
      .overrideProvider(AttachmentAccessPolicy)
      .useValue(policy)
      .overrideProvider(AttachmentCallerResolver)
      .useValue({ resolve: () => callerA1 })
      .overrideProvider(AttachmentRuntime)
      .useValue(new FixedRuntime());
  }
  const moduleRef = await builder.compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, storage, policy };
}

describe('attachments HTTP API: deny by default', () => {
  it.each([
    ['POST', '/api/v1/attachments'],
    ['POST', `/api/v1/attachments/${MISSING_ID}/complete`],
    ['GET', `/api/v1/attachments/${MISSING_ID}`],
    ['GET', `/api/v1/attachments/${MISSING_ID}/download`],
    ['POST', `/api/v1/attachments/${MISSING_ID}/mark-clean`],
  ])('%s %s answers 401 until real authentication is wired', async (method, url) => {
    const { app: running } = await start({ wired: false });

    const response = await running.inject({
      method: method as 'GET' | 'POST',
      url,
      ...(method === 'POST' && url === '/api/v1/attachments' ? { payload: BODY } : {}),
      ...(url.endsWith('/complete') ? { payload: { sha256: UPLOADED_SHA256 } } : {}),
    });

    expect(response.statusCode).toBe(401);
    expect(problemDetailsSchema.parse(response.json())).toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('attachments HTTP API: upload, confirm, scan, download', () => {
  it('runs the whole flow and never exposes the tenant, uploader or storage key', async () => {
    const { app: running, storage } = await start({
      wired: true,
      env: { DEPLOYMENT_PROFILE: 'local' },
    });

    const created = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      payload: BODY,
    });
    expect(created.statusCode).toBe(201);
    const { attachment, upload } = created.json<{
      attachment: { id: string; status: string };
      upload: { url: string; method: string; headers: Record<string, string> };
    }>();
    expect(attachment.status).toBe('pending_upload');
    expect(upload).toMatchObject({ method: 'PUT', headers: { 'content-length': '2048' } });
    expect(Object.keys(attachment).sort()).toEqual([
      'contentType',
      'createdAt',
      'filename',
      'id',
      'recordId',
      'recordType',
      'sizeBytes',
      'status',
    ]);

    const beforeUpload = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${attachment.id}/complete`,
      payload: { sha256: UPLOADED_SHA256 },
    });
    expect(beforeUpload.statusCode).toBe(422);
    expect(beforeUpload.json<{ code: string }>().code).toBe('UPLOAD_INCOMPLETE');

    storage.simulateUpload(
      `pending/${callerA1.tenantId}/${attachment.id}`,
      2048,
      'application/pdf',
    );
    const completed = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${attachment.id}/complete`,
      payload: { sha256: UPLOADED_SHA256 },
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json<{ status: string }>().status).toBe('quarantined');

    const early = await running.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachment.id}/download`,
    });
    expect(early.statusCode).toBe(404);

    const clean = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${attachment.id}/mark-clean`,
    });
    expect(clean.json<{ status: string }>().status).toBe('clean');

    const download = await running.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachment.id}/download`,
    });
    expect(download.statusCode).toBe(200);
    expect(download.json()).toMatchObject({
      filename: 'Site plan.pdf',
      download: { method: 'GET' },
    });
    const metadata = await running.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachment.id}`,
    });
    expect(metadata.json<{ status: string }>().status).toBe('clean');
  });

  it('rejects an upload that differs from its declaration with 422 UPLOAD_CONTENT_MISMATCH', async () => {
    const { app: running, storage } = await start({ wired: true });
    const created = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      payload: BODY,
    });
    const { attachment } = created.json<{ attachment: { id: string } }>();
    storage.simulateUpload(
      `pending/${callerA1.tenantId}/${attachment.id}`,
      4096,
      'application/pdf',
    );

    const response = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${attachment.id}/complete`,
      payload: { sha256: UPLOADED_SHA256 },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('UPLOAD_CONTENT_MISMATCH');
    const after = await running.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachment.id}`,
    });
    expect(after.json<{ status: string }>().status).toBe('rejected');
  });

  it.each<[number, string, DomainError]>([
    [429, 'RATE_LIMITED', new AttachmentCompletionBusyError(10)],
    [503, 'SERVICE_UNAVAILABLE', new AttachmentCompletionCapacityError(10)],
  ])('answers %i %s with Retry-After when a completion is refused', async (status, code, error) => {
    const { app: running } = await start({ wired: true });
    vi.spyOn(running.get(AttachmentService), 'completeUpload').mockRejectedValueOnce(error);

    const response = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${MISSING_ID}/complete`,
      payload: { sha256: UPLOADED_SHA256 },
    });

    expect(response.statusCode).toBe(status);
    expect(response.json<{ code: string }>().code).toBe(code);
    expect(response.headers['retry-after']).toBe('10');
  });

  it('refuses mark-clean outside the local profile with 403', async () => {
    const { app: running } = await start({ wired: true, env: { DEPLOYMENT_PROFILE: 'demo' } });

    const response = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${MISSING_ID}/mark-clean`,
    });

    expect(response.statusCode).toBe(403);
    expect(response.json<{ code: string }>().code).toBe('FORBIDDEN');
  });

  it('answers 404 for a missing or hidden id, with the same body', async () => {
    const { app: running, policy } = await start({ wired: true });
    const created = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      payload: BODY,
    });
    const { attachment } = created.json<{ attachment: { id: string } }>();
    policy.canViewResult = false;

    const hidden = await running.inject({
      method: 'GET',
      url: `/api/v1/attachments/${attachment.id}`,
    });
    const missing = await running.inject({
      method: 'GET',
      url: `/api/v1/attachments/${MISSING_ID}`,
    });

    expect(hidden.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    const strip = (body: { instance?: string; requestId?: string }) => ({
      ...body,
      instance: undefined,
      requestId: undefined,
    });
    expect(strip(hidden.json())).toEqual(strip(missing.json()));
  });

  it('answers 422 when the body names a record the caller cannot attach to', async () => {
    const { app: running, policy } = await start({ wired: true });
    policy.canAttachResult = false;

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      payload: BODY,
    });

    expect(response.statusCode).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('REFERENCE_INVALID');
  });

  it.each([
    ['a type outside the allow-list', { contentType: 'text/html' }, 415, 'UNSUPPORTED_MEDIA_TYPE'],
    ['a size over the limit', { sizeBytes: 999_999_999_999 }, 413, 'PAYLOAD_TOO_LARGE'],
    ['a non-uuid record id', { recordId: 'nope' }, 400, 'VALIDATION_FAILED'],
    ['a zero size', { sizeBytes: 0 }, 400, 'VALIDATION_FAILED'],
    [
      'an unknown field',
      { tenantId: '11111111-1111-4111-8111-111111111111' },
      400,
      'VALIDATION_FAILED',
    ],
  ])('refuses %s', async (_label, patch, status, code) => {
    const { app: running } = await start({ wired: true });

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      payload: { ...BODY, ...patch },
    });

    expect(response.statusCode).toBe(status);
    expect(response.json<{ code: string }>().code).toBe(code);
  });

  it.each([
    ['no body', undefined],
    ['no hash', {}],
    ['a short hash', { sha256: 'ab' }],
    ['an uppercase hash', { sha256: UPLOADED_SHA256.toUpperCase() }],
    ['an unknown field', { sha256: UPLOADED_SHA256, storageKey: 't/x' }],
  ])('refuses to complete with %s', async (_label, payload) => {
    const { app: running } = await start({ wired: true });

    const response = await running.inject({
      method: 'POST',
      url: `/api/v1/attachments/${MISSING_ID}/complete`,
      ...(payload === undefined ? {} : { payload }),
    });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe('VALIDATION_FAILED');
  });

  it('rejects a malformed attachment id with 400', async () => {
    const { app: running } = await start({ wired: true });

    const response = await running.inject({ method: 'GET', url: '/api/v1/attachments/not-a-uuid' });

    expect(response.statusCode).toBe(400);
  });
});
