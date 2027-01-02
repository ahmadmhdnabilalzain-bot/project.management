import { describe, expect, it } from 'vitest';
import { decide } from './decide.js';
import { assignment, ORG, principal, resource } from './fixtures.js';
import { PARTY_CEILINGS, PARTY_CLASS_IDS, type Permission } from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';
import type { PartyType } from './model.js';

const OTHER_ORG = 'org-other';
const ceilings: Readonly<Record<string, readonly Permission[]>> = PARTY_CEILINGS;

/** Wages, staff documents and subcontract money. */
const PRIVATE: readonly Permission[] = [
  'man_hours:view',
  'worker:view_wage',
  'person_document:view',
  'subcontract:view',
  'subcontract_payment:view',
  'rate_buildup:view',
];
const CLAIM_AMOUNT: Permission = 'ipc:view_amount';

describe('money and staff documents in the class ceilings (L-039, L-062, RULINGS 10 and 14)', () => {
  it('only the contractor class holds the payment-claim amount', () => {
    const holders = PARTY_CLASS_IDS.filter((id) => ceilings[id]?.includes(CLAIM_AMOUNT));

    expect(holders).toEqual(['contractor']);
  });

  it('the consultant class holds no contract value', () => {
    expect(ceilings['consultant']).not.toContain('contract:view_value');
  });

  it.each(['developer', 'consultant', 'verifier', 'operator'])(
    '%s holds no wage, staff document or subcontract money',
    (party) => {
      expect(PRIVATE.filter((permission) => ceilings[party]?.includes(permission))).toEqual([]);
    },
  );
});

// A tax invoice is addressed to the client, so "assigned to my organisation" must not open it.
describe('a tax invoice is read by its own organisation only (RULINGS 14)', () => {
  const holders = ROLE_IDS.flatMap((id) =>
    ROLE_GRANTS[id].permissions
      .filter((permission) => permission.startsWith('taxinvoice:'))
      .flatMap((permission) =>
        ROLE_GRANTS[id].parties.map((party) => [id, party as PartyType, permission] as const),
      ),
  );
  const decideOn = (
    [id, party, permission]: (typeof holders)[number],
    ownerOrgId: string,
    assignedOrgId?: string,
  ) =>
    decide({
      principal: principal([assignment(id)], party),
      permission,
      resource: resource({
        ownerOrgId,
        ...(assignedOrgId === undefined ? {} : { assignedOrgId }),
        createdBy: 'user-1',
        makerUserIds: ['user-2'],
      }),
    });

  it('has something to check', () => {
    expect(holders.map(([, , permission]) => permission)).toContain('taxinvoice:view');
  });

  it.each(holders)('%s as %s: %s never reaches another organisation', (...holder) => {
    expect(decideOn(holder, OTHER_ORG).effect).toBe('deny');
    expect(decideOn(holder, OTHER_ORG, ORG).effect).toBe('deny');
  });
});

describe('built-in host-tenant roles open no money and no staff documents', () => {
  const sensitive = [CLAIM_AMOUNT, ...PRIVATE];

  it.each(ROLE_IDS.filter((id) => ROLE_GRANTS[id].parties.includes('host_tenant')))(
    '%s grants none of them',
    (id) => {
      const held: readonly string[] = ROLE_GRANTS[id].permissions;

      expect(sensitive.filter((permission) => held.includes(permission))).toEqual([]);
    },
  );

  // The host can be the client or a consultant; neither may reach these through any built-in role.
  it.each(['developer', 'consultant'] as const)('a host %s reaches none of them', (party) => {
    const reached = ROLE_IDS.flatMap((id) =>
      sensitive
        .filter(
          (permission) =>
            decide({
              principal: principal([assignment(id, { scope: { level: 'tenant' } })], party, {
                hostTenant: true,
              }),
              permission,
              resource: resource({ ownerOrgId: ORG }),
            }).effect === 'allow',
        )
        .map((permission) => `${id}: ${permission}`),
    );

    expect(reached).toEqual([]);
  });
});

describe('the hours of a month are confirmed by two roles of the contractor', () => {
  it('the HSE manager and the project manager, and no other', () => {
    const holders = ROLE_IDS.filter((id) =>
      ROLE_GRANTS[id].permissions.includes('man_hours:approve'),
    );
    expect([...holders].sort()).toEqual(['hse_manager', 'project_manager']);
  });
});
