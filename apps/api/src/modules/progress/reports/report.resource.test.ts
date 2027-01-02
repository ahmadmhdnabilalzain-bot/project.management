import type { FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { PlanParties } from '../plan.resource.js';
import { progressReportResource } from './report.resource.js';

const project = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const principal = { tenantId: 't', orgId: 'own', partyType: 'developer' };
let parties: PlanParties;

vi.mock('../plan.resource.js', () => ({ loadPlanParties: () => Promise.resolve(parties) }));
vi.mock('../../../platform/authz/index.js', () => ({ getRequestPrincipal: () => principal }));

const resolve = () =>
  progressReportResource({ params: { projectId: project } } as unknown as FastifyRequest);

describe('the resource of a progress report', () => {
  // The guard answers a stranger first; this holds if a route ever reaches the resolver without it.
  it('is not there for a company that takes no part in the project', async () => {
    parties = { participates: false, mainContractors: [] };

    await expect(resolve()).resolves.toBeUndefined();
  });

  it('tells a contractor that is not a main contractor nothing, with no main contractor', async () => {
    parties = { participates: true, mainContractors: [] };
    principal.partyType = 'contractor';

    await expect(resolve()).resolves.toBeUndefined();
    principal.partyType = 'developer';
  });

  it('belongs to the main contractor for a company that does', async () => {
    parties = { participates: true, mainContractors: ['main'] };

    await expect(resolve()).resolves.toMatchObject({ ownerOrgId: 'main', dimensions: 'none' });
  });
});
