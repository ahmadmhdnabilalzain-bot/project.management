import type { FastifyReply } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { PrincipalRequest } from '../../../platform/authz/request-principal.js';
import { createStub } from '../../../../test/support/create-stub.js';
import type { SubmittalCommands } from './submittal.commands.js';
import { SubmittalController } from './submittal.controller.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';
import type { SubmittalFileService } from './submittal-file.service.js';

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
