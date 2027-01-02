import { describe, expect, it } from 'vitest';
import {
  installationAiSettings,
  projectAssistant,
} from '../../../src/modules/assistant/assistant.resources.js';

const request = (roles: readonly string[] | undefined) =>
  ({
    principal: { tenantId: 't', userId: 'u', orgId: 'o' },
    ...(roles === undefined ? {} : { company: { orgId: 'o', roles } }),
    params: {},
  }) as unknown as Parameters<typeof installationAiSettings>[0];

const seats = (
  ...assignments: { role: string; disciplines: 'all' | string[] }[]
): Parameters<typeof projectAssistant>[0] =>
  ({
    principal: {
      tenantId: 't',
      userId: 'u',
      orgId: 'o',
      partyType: 'consultant',
      assignments: assignments.map(({ role, disciplines }) => ({
        roleId: role,
        scope: { level: 'project', projectId: 'p' },
        disciplines,
        locationPrefixes: 'all',
      })),
    },
    params: { projectId: 'p' },
  }) as unknown as Parameters<typeof projectAssistant>[0];

describe('a person with several roles asks', () => {
  it('judges each role by its own limits, so a first role without the permission refuses none', () => {
    const request = seats(
      { role: 'no_such_role', disciplines: ['ARC'] },
      { role: 'resident_engineer', disciplines: ['MEP'] },
    );

    expect(projectAssistant(request)).toMatchObject({ discipline: 'MEP' });
  });
});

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
