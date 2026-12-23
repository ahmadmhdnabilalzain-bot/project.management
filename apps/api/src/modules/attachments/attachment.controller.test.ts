import { describe, expect, it } from 'vitest';
import { TAKES_A_COPY_KEY } from '../../platform/authz/require-permission.decorator.js';
import type { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { createStub } from '../../../test/support/create-stub.js';
import { AttachmentController } from './attachment.controller.js';
import type { AttachmentService } from './attachment.service.js';
import type { IdempotencyService, IdempotentRequest } from '../../platform/idempotency/index.js';
import { principalFor } from '../../../test/support/attachments-fixtures.js';

const TENANT = '0190a000-0000-7000-8000-000000000001';
const PROJECT = '0190a000-0000-7000-8000-000000000002';
const USER = '0190a000-0000-7000-8000-000000000003';

describe('AttachmentController route marks', () => {
  it('marks the download as handing out a copy, so a suspended party taking one is audited', () => {
    const takesACopy = Reflect.getMetadata(
      TAKES_A_COPY_KEY,
      // The function Nest reads the metadata from; it is never called.
      Object.getOwnPropertyDescriptor(AttachmentController.prototype, 'download')?.value as object,
    ) as unknown;

    expect(takesACopy).toBe(true);
  });
});

describe('AttachmentController idempotency', () => {
  /** What the controller claims the key with, for a caller of the given company. */
  async function claimFor(orgId: string): Promise<IdempotentRequest | undefined> {
    let claimed: IdempotentRequest | undefined;
    const idempotency = {
      execute: (request: IdempotentRequest) => {
        claimed = request;
        return Promise.resolve({ replayed: false, response: { status: 201, headers: {} } });
      },
    } as unknown as IdempotencyService;
    const service = { prepareUpload: () => Promise.resolve(() => Promise.reject(new Error())) };
    const controller = new AttachmentController(
      service as unknown as AttachmentService,
      idempotency,
      createStub<CursorSigner>({}),
    );
    const principal = principalFor('site_engineer', {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: USER,
      orgId,
    });

    await controller.create(
      { principal } as unknown as Parameters<AttachmentController['create']>[0],
      {} as Parameters<AttachmentController['create']>[1],
      PROJECT,
      '"same-key-for-both-companies"',
      {
        recordType: 'rfi',
        recordId: TENANT,
        filename: 'plan.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
      },
    );
    return claimed;
  }

  it('claims the key in the scope of the caller’s company, so another never gets its replay', async () => {
    expect((await claimFor('org-a'))?.scope).toEqual({
      tenantId: TENANT,
      projectId: PROJECT,
      partyOrgId: 'org-a',
    });
  });
});
