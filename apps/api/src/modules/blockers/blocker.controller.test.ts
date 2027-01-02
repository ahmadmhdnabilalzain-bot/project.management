import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { PrincipalRequest } from '../../platform/authz/request-principal.js';
import type { Database } from '../../platform/database/database.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import type { BlockerCommands } from './blocker.commands.js';
import { BlockerController } from './blocker.controller.js';
import type { BlockerEditing } from './blocker.editing.js';
import type { BlockerReading } from './blocker.reading.js';
import type { BlockerService } from './blocker.service.js';

type Query = Parameters<BlockerController['list']>[2];

const PROJECT = '11111111-1111-4111-8111-111111111111';
const NEXT = { at: '2026-01-01T00:00:00.000000Z', id: PROJECT };

describe('a cursor of the blocker list', () => {
  const controller = new BlockerController(
    createStub<BlockerService>({}),
    createStub<Database>({ withScope: () => Promise.resolve({ items: [], next: NEXT }) }),
    createStub<BlockerCommands>({}),
    new CursorSigner(randomBytes(32), { now: () => new Date() }),
    createStub<BlockerReading>({}),
    createStub<BlockerEditing>({}),
  );
  const request = createStub<PrincipalRequest>({
    headers: {},
    principal: createStub({
      tenantId: 't',
      userId: 'u',
      orgId: 'o',
      partyType: 'contractor',
      assignments: [],
    }),
    scope: { tenantId: 't' },
  });
  const read = (projectId: string, query: Partial<Query>) =>
    controller.list(request, projectId, { limit: 2, ...query });

  it.each([
    ['another project', '22222222-2222-4222-8222-222222222222', {}],
    ['another filter', PROJECT, { 'filter[status]': ['open'] }],
  ])('is refused under %s', async (_what, projectId, filter) => {
    const cursor = (await read(PROJECT, {})).nextCursor ?? '';

    await expect(read(PROJECT, { cursor })).resolves.toBeDefined();
    await expect(read(projectId, { ...filter, cursor })).rejects.toMatchObject({
      fieldErrors: [{ path: 'cursor', message: 'CURSOR_INVALID' }],
    });
  });
});
