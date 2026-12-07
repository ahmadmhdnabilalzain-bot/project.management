import { describe, expect, it } from 'vitest';
import { scopeMarkFailure } from './decision-rules.js';
import { assignment } from './fixtures.js';
import {
  BASELINE_PERMISSIONS,
  PARTY_CEILINGS,
  PERMISSION_SCOPES,
  PERMISSIONS,
  type Permission,
} from './generated/catalogue.js';
import { ROLE_GRANTS, ROLE_IDS, type RoleId } from './generated/role-grants.js';
import { ReasonCode } from './model.js';

const holders = (permission: Permission): RoleId[] =>
  ROLE_IDS.filter((id) => (ROLE_GRANTS[id].permissions as readonly string[]).includes(permission));
const partiesOf = (id: RoleId) => ROLE_GRANTS[id].parties as readonly string[];

describe('permission catalogue, P-CAT landing', () => {
  it('puts the all-party read strings of the R1 designs in the baseline', () => {
    for (const permission of [
      'attendance_headcount:view',
      'code_basis:view',
      'ai_assistant:use',
      'client_decision:view',
      'responsibility:view',
      'emergency_plan:view',
      'project_stage:view',
      'material_check:view',
    ] as Permission[]) {
      expect(BASELINE_PERMISSIONS, permission).toContain(permission);
    }
  });

  describe('operator plane (O)', () => {
    const operatorStrings = PERMISSIONS.filter((p) => PERMISSION_SCOPES[p] === 'operator_plane');

    it('marks exactly the operator-plane strings of the tenant onboarding design', () => {
      expect([...operatorStrings].sort()).toEqual([
        'operator_access:approve',
        'operator_access:request',
        'operator_access:review',
        'operator_invitation:reissue',
        'operator_tenant:offboard',
        'operator_tenant:provision',
        'operator_tenant:suspend',
        'operator_tenant:view',
      ]);
    });

    it('is in no party ceiling', () => {
      for (const list of Object.values(PARTY_CEILINGS)) {
        for (const permission of operatorStrings) {
          expect(list).not.toContain(permission);
        }
      }
    });

    it.each(['tenant', 'project'] as const)(
      'fails closed on a %s-scope assignment, whatever a custom role holds',
      (level) => {
        const a = assignment(
          'tenant_admin',
          level === 'tenant' ? { scope: { level: 'tenant' } } : {},
        );
        for (const permission of operatorStrings) {
          expect(scopeMarkFailure(a, permission), permission).toBe(ReasonCode.OperatorPlaneOnly);
        }
      },
    );
  });

  describe('money and person visibility (L-039, RULINGS R7)', () => {
    it('keeps incident cost and plant hire cost away from the consultant and supplier classes', () => {
      for (const permission of [
        'incident_cost:view',
        'incident_cost:edit',
        'plant_hire:view_cost',
        'plant_hire:create',
        'plant_hire:edit',
        'plant_hire:amend',
        'plant_hire:confirm',
        'plant_hire:reconcile',
      ] as Permission[]) {
        expect(PARTY_CEILINGS.consultant, permission).not.toContain(permission);
        expect(PARTY_CEILINGS.supplier, permission).not.toContain(permission);
        expect(PARTY_CEILINGS.verifier, permission).not.toContain(permission);
        for (const id of holders(permission)) {
          expect(partiesOf(id), `${id}: ${permission}`).not.toContain('consultant');
        }
      }
    });

    it('keeps the technical tender evaluator away from every price string', () => {
      const evaluator = ROLE_GRANTS.tender_evaluator.permissions as readonly string[];
      expect(evaluator.some((p) => p.startsWith('tender_price:'))).toBe(false);
      expect(evaluator).not.toContain('tender_award:approve');
    });

    it('gives incident:view_medical to employer HSE and HR roles only, never the consultant adviser', () => {
      expect(holders('incident:view_medical').sort()).toEqual(
        ['hr_officer', 'hse_manager', 'subcontractor_hse_representative'].sort(),
      );
      expect(PARTY_CEILINGS.consultant).not.toContain('incident:view_medical');
      expect(PARTY_CEILINGS.developer).not.toContain('incident:view_medical');
    });

    it('lets only the developer class approve a client decision', () => {
      expect(PARTY_CEILINGS.contractor).not.toContain('client_decision:approve');
      expect(PARTY_CEILINGS.consultant).not.toContain('client_decision:approve');
      expect(PARTY_CEILINGS.subcontractor).not.toContain('client_decision:approve');
      for (const id of holders('client_decision:approve')) {
        expect(partiesOf(id), id).toEqual(['developer']);
      }
    });
  });

  describe('handover (design 13.4)', () => {
    it('lets the contractor create and submit a taking-over certificate and the consultant only review and certify', () => {
      expect(PARTY_CEILINGS.contractor).toEqual(
        expect.arrayContaining(['toc:create', 'toc:submit']),
      );
      expect(PARTY_CEILINGS.consultant).toEqual(
        expect.arrayContaining(['toc:review', 'toc:certify']),
      );
      expect(PARTY_CEILINGS.consultant).not.toContain('toc:create');
      expect(PARTY_CEILINGS.developer).toEqual(expect.arrayContaining(['toc:view', 'toc:approve']));
      expect(PARTY_CEILINGS.developer).not.toContain('toc:certify');
      expect(holders('toc:create').every((id) => !partiesOf(id).includes('consultant'))).toBe(true);
    });

    it('gives a subcontractor only its own close-out items, never review or approval', () => {
      expect(PARTY_CEILINGS.subcontractor).toEqual(
        expect.arrayContaining(['closeout:view', 'closeout:edit', 'closeout:submit']),
      );
      for (const permission of [
        'closeout:review',
        'closeout:approve',
        'closeout:admin',
        'toc:certify',
      ]) {
        expect(PARTY_CEILINGS.subcontractor, permission).not.toContain(permission);
      }
    });
  });

  describe('material samples (L-050)', () => {
    it('keeps the seal tag, withdrawal and retraction in the consultant class', () => {
      for (const permission of [
        'approved_sample:tag',
        'approved_sample:withdraw',
        'approved_sample:retract',
      ] as Permission[]) {
        expect(PARTY_CEILINGS.contractor, permission).not.toContain(permission);
        expect(PARTY_CEILINGS.subcontractor, permission).not.toContain(permission);
        expect(PARTY_CEILINGS.consultant, permission).toContain(permission);
        for (const id of holders(permission)) {
          expect(partiesOf(id), id).toEqual(['consultant']);
        }
      }
    });
  });

  describe('lifting (plant design)', () => {
    it('gives the consultant class view on lift plans and weather, and no step', () => {
      expect(PARTY_CEILINGS.consultant).toContain('lift_plan:view');
      for (const permission of ['lift_plan:approve', 'lift_plan:create', 'weather_hold:clear']) {
        expect(PARTY_CEILINGS.consultant, permission).not.toContain(permission);
      }
      expect(PARTY_CEILINGS.developer).not.toContain('lift_plan:view');
    });
  });
});
