import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Permission, Principal, RoleAssignment } from '@pm/policy';
import { getLoggerToken } from 'nestjs-pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import {
  AttachmentController,
  registerAttachmentParent,
} from '../src/modules/attachments/attachment.controller.js';
import {
  AttachmentAccessPolicy,
  AttachmentCallerResolver,
  AttachmentRuntime,
} from '../src/modules/attachments/attachment.ports.js';
import { AttachmentRepository } from '../src/modules/attachments/attachment.repository.js';
import type { PrincipalRequest } from '../src/platform/authz/index.js';
import { Database } from '../src/platform/database/database.js';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import {
  callerA1,
  FixedRuntime,
  InMemoryAttachmentRepository,
  RECORD_ID,
  StubPolicy,
  TENANT_A,
  testConfig,
  USER_1,
} from './support/attachments-fixtures.js';

const OWN_ORG = 'org-subcontractor';
const PROJECT = 'project-1';
const BODY = {
  recordType: 'rfi',
  recordId: RECORD_ID,
  filename: 'Site plan.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2048,
};

const assignmentOf = (roleId: RoleAssignment['roleId']): RoleAssignment => ({
  roleId,
  scope: { level: 'project', projectId: PROJECT },
});

/** A contractor's document controller: limited to its own organisation (A2). */
const controller: Principal = {
  userId: USER_1,
  tenantId: TENANT_A,
  orgId: OWN_ORG,
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments: [assignmentOf('contractor_document_controller')],
};

let app: NestFastifyApplication | undefined;
let unregister: (() => void) | undefined;
afterEach(async () => {
  unregister?.();
  unregister = undefined;
  await app?.close();
  app = undefined;
});

/** The real global guard, a principal on every request and an in-memory parent record. */
async function start(
  parent: { ownerOrgId: string; write?: Permission } | 'unknown-type' | 'missing',
) {
  const config = testConfig();
  const repository = new InMemoryAttachmentRepository();
  const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({})
    .overrideProvider(ObjectStorage)
    .useValue(new InMemoryObjectStorage())
    .overrideProvider(AttachmentRepository)
    .useValue(repository)
    .overrideProvider(AttachmentAccessPolicy)
    .useValue(new StubPolicy())
    .overrideProvider(AttachmentCallerResolver)
    .useValue({ resolve: () => callerA1 })
    .overrideProvider(AttachmentRuntime)
    .useValue(new FixedRuntime())
    .overrideProvider(getLoggerToken(AttachmentController.name))
    .useValue(logger)
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      (request as PrincipalRequest).principal = controller;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  if (parent !== 'unknown-type') {
    unregister = registerAttachmentParent('rfi', () =>
      Promise.resolve(
        parent === 'missing'
          ? undefined
          : {
              resource: { tenantId: TENANT_A, projectId: PROJECT, ownerOrgId: parent.ownerOrgId },
              view: 'rfi:view',
              write: [parent.write ?? 'rfi:edit'],
            },
      ),
    );
  }
  return { app, repository, logger };
}

const create = (running: NestFastifyApplication) =>
  running.inject({ method: 'POST', url: '/api/v1/attachments', payload: BODY });

describe('attachments HTTP API: the parent record decides', () => {
  it('lets a caller attach to and read a parent they can see and write', async () => {
    const { app: running } = await start({ ownerOrgId: OWN_ORG });

    const created = await create(running);
    const { id } = created.json<{ attachment: { id: string } }>().attachment;
    const read = await running.inject({ method: 'GET', url: `/api/v1/attachments/${id}` });

    expect(created.statusCode).toBe(201);
    expect(read.statusCode).toBe(200);
  });

  it.each([
    ['belongs to another organisation', { ownerOrgId: 'org-other' }],
    ['does not exist', 'missing'],
    ['has a type no module registered', 'unknown-type'],
  ] as const)('answers 404 when the parent record %s', async (_label, parent) => {
    const { app: running, repository } = await start(parent);
    await repository.insert(
      {
        id: '00000000-0000-4000-8000-0000000000aa',
        tenantId: TENANT_A,
        recordType: 'rfi',
        recordId: RECORD_ID,
        uploadedBy: USER_1,
        originalFilename: 'a.pdf',
        declaredContentType: 'application/pdf',
        sizeBytes: 1,
        status: 'clean',
        storageKey: 'k',
        createdAt: new Date(0),
      },
      new Date(0),
    );
    const base = '/api/v1/attachments/00000000-0000-4000-8000-0000000000aa';

    const responses = await Promise.all([
      create(running),
      running.inject({ method: 'GET', url: base }),
      running.inject({ method: 'GET', url: `${base}/download` }),
      running.inject({ method: 'POST', url: `${base}/complete` }),
      running.inject({ method: 'POST', url: `${base}/mark-clean` }),
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([404, 404, 404, 404, 404]);
  });

  it('answers 403 to writes and 200 to reads when the caller can only view the parent', async () => {
    // A document controller sees RFIs but never closes them.
    const {
      app: running,
      repository,
      logger,
    } = await start({ ownerOrgId: OWN_ORG, write: 'rfi:close' });
    const id = '00000000-0000-4000-8000-0000000000bb';
    await repository.insert(
      {
        id,
        tenantId: TENANT_A,
        recordType: 'rfi',
        recordId: RECORD_ID,
        uploadedBy: USER_1,
        originalFilename: 'a.pdf',
        declaredContentType: 'application/pdf',
        sizeBytes: 1,
        status: 'pending_upload',
        // A real key shape: a row may only name a key of its own tenant.
        storageKey: `pending/${TENANT_A}/${id}`,
        createdAt: new Date(0),
      },
      new Date(0),
    );
    const base = `/api/v1/attachments/${id}`;

    const writes = await Promise.all([
      create(running),
      running.inject({
        method: 'POST',
        url: `${base}/complete`,
        payload: { sha256: 'a'.repeat(64) },
      }),
      running.inject({ method: 'POST', url: `${base}/mark-clean` }),
    ]);
    const read = await running.inject({ method: 'GET', url: base });

    expect(writes.map((response) => response.statusCode)).toEqual([403, 403, 403]);
    expect(read.statusCode).toBe(200);
    expect(logger.info).toHaveBeenCalledWith(
      {
        principalId: USER_1,
        permission: 'attachment:add',
        resourceType: 'attachment',
        resourceId: undefined,
        effect: 'deny',
        visibility: 'visible',
        reason: 'NO_GRANT',
      },
      'Authorization decision',
    );
  });
});
