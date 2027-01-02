import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../platform/database/database.js';
import type { IdempotencyService } from '../../platform/idempotency/index.js';
import type { EmergencyExternalService } from './emergency-external.service.js';
import { EmergencyController } from './emergency.controller.js';
import { emergencyForbidden } from './emergency.errors.js';
import type { EmergencyService } from './emergency.service.js';

// A real session is answered by the route's permission or by the session layer before the tree's
// own rule about parties is asked, so the order is pinned here, at the controller.
vi.mock('../../platform/authz/index.js', async (original) => ({
  ...(await original<object>()),
  getRequestPrincipal: () => ({ tenantId: 'tenant', orgId: 'org', userId: 'user' }),
}));

describe('a stored answer', () => {
  it('is replayed only after the caller is asked whether they may still edit', async () => {
    const stored = vi.fn(() => ({ response: { body: 'the stored tree' } }));
    const idempotency = {
      execute: async (
        _request: unknown,
        _work: unknown,
        mayReplay: (tx: unknown) => Promise<unknown>,
      ) => {
        await mayReplay(null);
        return stored();
      },
    } as unknown as IdempotencyService;
    const service = {
      assertEditor: () => Promise.reject(emergencyForbidden()),
    } as unknown as EmergencyService;
    const controller = new EmergencyController(
      service,
      null as unknown as EmergencyExternalService,
      null as unknown as Database,
      idempotency,
      null as never,
    );
    const request = {
      headers: { 'idempotency-key': `"${randomUUID()}"` },
    } as unknown as FastifyRequest;

    await expect(controller.confirm(request, randomUUID())).rejects.toMatchObject({ status: 403 });
    expect(stored).not.toHaveBeenCalled();
  });
});
