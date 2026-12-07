import { describe, expect, it } from 'vitest';
import {
  BASELINE_PERMISSIONS,
  PARTY_CEILINGS,
  PERMISSION_SCOPES,
  PERMISSIONS,
  type Permission,
} from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS } from './generated/role-grants.js';

const holdersOf = (permission: Permission) =>
  ROLE_IDS.filter((id) => ROLE_GRANTS[id].permissions.includes(permission));

describe('catalogue v3 (permission requests from the R1 designs)', () => {
  it.each([
    'blocker:view',
    'blocker:create',
    'blocker:edit',
    'blocker:assign',
    'blocker:close',
    'deviation:create',
    'deviation:approve',
    'authority_inspection:comment',
    'authority_inspection:record_result',
    'org_chart:view',
    'approved_sample:view',
    'submittal:acknowledge',
    'baseline:approve',
    'stamp:apply',
    'signature:revoke',
    'user:invite_batch',
    'form_submission:withdraw',
  ] as Permission[])('%s is in the catalogue', (permission) => {
    expect(PERMISSIONS).toContain(permission);
  });

  it('puts the four read permissions of the dashboards request in the baseline', () => {
    for (const permission of [
      'org_chart:view',
      'approved_sample:view',
      'deviation:view',
      'authority_inspection:view',
    ] as Permission[]) {
      expect(BASELINE_PERMISSIONS).toContain(permission);
    }
  });

  it('keeps authority_inspection:comment out of the baseline and off contractor roles', () => {
    expect(BASELINE_PERMISSIONS).not.toContain('authority_inspection:comment');
    const holders = holdersOf('authority_inspection:comment');
    expect(holders.length).toBeGreaterThan(0);
    for (const id of holders) {
      const parties = ROLE_GRANTS[id].parties as readonly string[];
      expect(
        parties.some((p) => p === 'consultant' || p === 'developer'),
        id,
      ).toBe(true);
      expect(parties.includes('contractor'), id).toBe(false);
      expect(parties.includes('subcontractor'), id).toBe(false);
    }
  });

  it('lets the subcontractor class create a deviation but not decide one (VR-1)', () => {
    expect(PARTY_CEILINGS.subcontractor).toContain('deviation:create');
    expect(PARTY_CEILINGS.subcontractor).not.toContain('deviation:approve');
    expect(PARTY_CEILINGS.subcontractor).not.toContain('deviation:review');
    expect(PARTY_CEILINGS.developer).toContain('deviation:approve');
    expect(PARTY_CEILINGS.contractor).not.toContain('deviation:approve');
  });

  it('keeps the batch invitation with the tenant admin and, for its own staff, the organisation admin', () => {
    expect(PERMISSION_SCOPES['user:invite_batch']).toBe('tenant');
    expect(holdersOf('user:invite_batch').sort()).toEqual(['organisation_admin', 'tenant_admin']);
  });

  it('gives the organisation admin the strings the designs left without a holder', () => {
    for (const permission of [
      'participant:accept',
      'organisation:export',
      'stamp:manage',
      'stamp:revoke',
    ] as Permission[]) {
      expect(holdersOf(permission), permission).toEqual(['organisation_admin']);
    }
    expect(ROLE_GRANTS.organisation_admin.parties).toEqual(['any']);
  });

  it('lets the owner side and the supervising consultant close an authority-inspection action', () => {
    const holders = holdersOf('authority_inspection:close_action');
    expect(holders).toContain('project_director');
    expect(holders).toContain('resident_engineer');
  });

  it('lets the developer class record the back-charge decision but not edit an NCR', () => {
    expect(PARTY_CEILINGS.developer).toContain('ncr:decide_backcharge');
    expect(PARTY_CEILINGS.developer).not.toContain('ncr:edit');
    expect(PARTY_CEILINGS.consultant).not.toContain('ncr:decide_backcharge');
    expect(holdersOf('ncr:decide_backcharge')).toContain('project_director');
  });

  it('keeps the tenant-level strings on the tenant admin only', () => {
    for (const permission of [
      'tenant:export',
      'tenant:offboard',
      'operator_access:consent',
      'user_session:revoke',
    ] as Permission[]) {
      expect(PERMISSION_SCOPES[permission], permission).toBe('tenant');
      expect(holdersOf(permission), permission).toEqual(['tenant_admin']);
    }
  });

  it('does not put contract-money permissions on the consultant ceiling (L-039)', () => {
    for (const permission of PARTY_CEILINGS.consultant) {
      expect(permission, permission).not.toMatch(/:view_cost$/);
    }
  });
});
