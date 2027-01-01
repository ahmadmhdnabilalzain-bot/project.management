import { randomBytes } from 'node:crypto';
import type { ListSubmittalsQuery } from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import { createStub } from '../../../../test/support/create-stub.js';
import type { SubmittalClarificationService } from './submittal-clarification.service.js';
import type { SubmittalCommands } from './submittal.commands.js';
import { SubmittalController } from './submittal.controller.js';
import type { SubmittalDocumentRequests } from './submittal-document-requests.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';
import type { SubmittalFileService } from './submittal-file.service.js';
import type { SubmittalSignatureService } from './submittal-signature.service.js';

const PROJECT = '11111111-1111-4111-8111-111111111111';

async function list(nextCursor: string | null) {
  const drafts = createStub<SubmittalDraftService>({
    list: () =>
      Promise.resolve({
        items: [],
        next: nextCursor === null ? null : { at: '2026-01-01T00:00:00.000000Z', id: PROJECT },
      }),
  });
  const header = vi.fn();
  const request = createStub<PrincipalRequest>({
    principal: createStub({
      tenantId: 't',
      userId: 'u',
      orgId: 'o',
      partyType: 'contractor',
      assignments: [],
    }),
  });
  const controller = new SubmittalController(
    drafts,
    createStub<SubmittalCommands>({}),
    createStub<SubmittalFileService>({}),
    createStub<CursorSigner>({ encode: () => nextCursor ?? '' }),
    createStub<SubmittalDocumentRequests>({}),
    createStub<SubmittalSignatureService>({}),
    createStub<SubmittalClarificationService>({}),
  );
  await controller.list(request, createStub<FastifyReply>({ header }), PROJECT, {
    limit: 2,
    'filter[kind]': ['mas', 'shop_drawing'],
  });
  return header;
}

describe('SubmittalController.list', () => {
  it('names the next page in a Link header, keeping the filters', async () => {
    expect(await list('abc')).toHaveBeenCalledWith(
      'link',
      `</api/v1/projects/${PROJECT}/submittals?limit=2&filter%5Bkind%5D=mas%2Cshop_drawing&cursor=abc>; rel="next"`,
    );
  });

  it('sends none on the last page', async () => {
    expect(await list(null)).not.toHaveBeenCalled();
  });
});

describe('a cursor of the submittal register', () => {
  const signer = new CursorSigner(randomBytes(32), { now: () => new Date() });
  const request = createStub<PrincipalRequest>({
    headers: {},
    principal: createStub({
      tenantId: 't',
      userId: 'u',
      orgId: 'o',
      partyType: 'contractor',
      assignments: [],
    }),
  });
  const controller = new SubmittalController(
    createStub<SubmittalDraftService>({
      list: () =>
        Promise.resolve({ items: [], next: { at: '2026-01-01T00:00:00.000000Z', id: PROJECT } }),
    }),
    createStub<SubmittalCommands>({}),
    createStub<SubmittalFileService>({}),
    signer,
    createStub<SubmittalDocumentRequests>({}),
    createStub<SubmittalSignatureService>({}),
    createStub<SubmittalClarificationService>({}),
  );
  const read = (projectId: string, query: Partial<ListSubmittalsQuery>) =>
    controller.list(request, createStub<FastifyReply>({ header: vi.fn() }), projectId, {
      limit: 2,
      ...query,
    });

  it.each([
    ['another project', '22222222-2222-4222-8222-222222222222', {}],
    ['another filter', PROJECT, { 'filter[waitingOn]': 'me' as const }],
  ])('is refused under %s', async (_what, projectId, filter) => {
    const cursor = (await read(PROJECT, {})).page.nextCursor ?? '';

    await expect(read(PROJECT, { cursor })).resolves.toBeDefined();
    await expect(read(projectId, { ...filter, cursor })).rejects.toMatchObject({
      fieldErrors: [{ path: 'cursor', message: 'CURSOR_INVALID' }],
    });
  });
});
