import { describe, expect, it, vi } from 'vitest';
import { Outbox } from '../../../platform/events/outbox.js';
import { DrawingModelService } from './drawing-model.service.js';
import type { DrawingService } from './drawing.service.js';

// The second line behind the permission and row security: a caller who holds the revision but is
// not the company whose file it is. The transaction is never reached.

const CALLER = { tenantId: 't', projectId: 'p', userId: 'u', orgId: 'reviewer' };

type Use = Parameters<DrawingService['withShownFile']>[3];

function serviceFor(ownerOrgId: string) {
  const file = { id: 'f', contentType: 'application/x-step' } as Parameters<Use>[1];
  const drawings: Pick<DrawingService, 'withShownFile'> = {
    withShownFile: (_caller, _drawing, _revision, use) =>
      use(undefined as unknown as Parameters<Use>[0], file, { ownerOrgId }),
  };
  return new DrawingModelService(drawings, { linkToDerived: vi.fn() }, new Outbox());
}

describe('asking for a model to be prepared again', () => {
  it('is refused to a company that holds the revision but did not upload its file', async () => {
    await expect(serviceFor('author').prepareAgain(CALLER, 'd', 'r')).rejects.toMatchObject({
      status: 403,
    });
  });
});
