import { decide, type Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import type { PrincipalRequest } from '../../platform/authz/index.js';
import { siteSettingsResource, weatherResource } from './site.resource.js';

const principal: Principal = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  orgId: 'org-1',
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments: [{ roleId: 'site_engineer', scope: { level: 'project', projectId: 'project-1' } }],
};

describe.each([
  ['weather', weatherResource],
  ['site settings', siteSettingsResource],
])('the %s resource', (_name, resolve) => {
  it('gives the owner organisation, without which an own-organisation role is refused', async () => {
    const request = { params: { projectId: 'project-1' }, principal };
    const resource = await resolve(request as unknown as PrincipalRequest);

    expect(resource).toMatchObject({ ownerOrgId: 'org-1', dimensions: 'none' });
    if (resource === undefined) throw new Error('no resource');
    expect(decide({ principal, permission: 'dsr:view', resource }).effect).toBe('allow');
  });
});
