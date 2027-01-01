import { describe, expect, it } from 'vitest';
import { installationAiSettings } from '../../../src/modules/assistant/assistant.resources.js';

const request = (roles: readonly string[] | undefined) =>
  ({
    principal: { tenantId: 't', userId: 'u', orgId: 'o' },
    ...(roles === undefined ? {} : { company: { orgId: 'o', roles } }),
    params: {},
  }) as unknown as Parameters<typeof installationAiSettings>[0];

describe('who the AI settings belong to', () => {
  it('names the host administrator’s company as the owner', () => {
    expect(installationAiSettings(request(['tenant_admin']))).toEqual({
      tenantId: 't',
      ownerOrgId: 'o',
    });
  });

  // The policy grants the permission to `tenant_admin` alone; this holds if that ever widens.
  it.each([[['organisation_admin']], [['read_only_auditor']], [[]], [undefined]])(
    'names no owner for the company roles %j',
    (roles) => {
      expect(installationAiSettings(request(roles))).toEqual({ tenantId: 't' });
    },
  );
});
