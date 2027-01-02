/** The route is the host administrator's even for somebody the policy would let edit a project. */
import type { FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { IdempotencyService } from '../../platform/idempotency/index.js';
import type { StructureImport } from '../project-structure/import/structure-import.js';
import { StructureImportController } from './structure-import.controller.js';

const imports = { preview: vi.fn(), importIn: vi.fn() };
const controller = new StructureImportController(
  imports as unknown as StructureImport,
  {} as IdempotencyService,
);
const guestAdministrator = {
  principal: { tenantId: 't', userId: 'u', orgId: 'o' },
  company: { orgId: 'o', roles: ['organisation_admin'], hostTenant: false },
} as unknown as FastifyRequest;

describe("the host's administrator alone", () => {
  it('previews and imports', async () => {
    const body = { content: 'eA==' };

    await expect(controller.preview(guestAdministrator, 'p', body)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      controller.importFile(guestAdministrator, {} as never, 'p', body),
    ).rejects.toMatchObject({ status: 403 });
    expect(imports.preview).not.toHaveBeenCalled();
    expect(imports.importIn).not.toHaveBeenCalled();
  });
});
