import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { companyPapers } from './documents.resources.js';

/**
 * The session source refuses another company's path before this runs; the resource must still name
 * the company of the path, never the caller's, so the company decision can refuse it too.
 */
describe('the owner of a company’s papers', () => {
  it('is the organisation the path names', async () => {
    const request = {
      principal: { tenantId: 't', orgId: 'mine' },
      params: { organisationId: 'another' },
    } as unknown as FastifyRequest;

    expect(await companyPapers(request)).toEqual({ tenantId: 't', ownerOrgId: 'another' });
  });
});
