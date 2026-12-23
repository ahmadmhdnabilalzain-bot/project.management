import { describe, expect, it } from 'vitest';
import {
  canSeeInspection,
  type InspectionCaller,
  type InspectionInvolvement,
  inspectionVisibility,
  inspectionVisibilityWithin,
  visibleInspections,
} from './inspection-visibility.js';

const CONTRACTOR = 'org-contractor';
const SUBCONTRACTOR = 'org-subcontractor';
const CONSULTANT = 'org-consultant';
const OTHER_SUB = 'org-other-subcontractor';
const DEVELOPER = 'org-developer';

const request: InspectionInvolvement = {
  ownerOrgId: CONTRACTOR,
  counterpartOrgId: CONSULTANT,
  packageOrgId: SUBCONTRACTOR,
};

const ALLOWED = { canView: true, inScope: true } as const;

const caller = (organisationId: string, clientSide = false): InspectionCaller => ({
  organisationId,
  clientSide,
});

describe('inspection visibility (the party matrix)', () => {
  it.each([
    ['the requesting organisation', caller(CONTRACTOR), 'full'],
    ['the inspecting organisation', caller(CONSULTANT), 'full'],
    ['the subcontractor of the package', caller(SUBCONTRACTOR), 'full'],
    ['the client side', caller(DEVELOPER, true), 'status_and_result'],
    ['an uninvolved subcontractor', caller(OTHER_SUB), 'hidden'],
    ['an uninvolved organisation that is not the client side', caller(DEVELOPER), 'hidden'],
  ] as const)('shows_%s_%s', (_name, who, expected) => {
    expect(inspectionVisibility(who, request)).toBe(expected);
  });

  it('shows_the_client_side_the_full_record_when_it_is_also_involved', () => {
    expect(inspectionVisibility(caller(CONTRACTOR, true), request)).toBe('full');
  });

  it('keeps_an_unsent_request_with_the_company_that_writes_it', () => {
    const unsent: InspectionInvolvement = { ...request, unsent: true };
    expect(inspectionVisibility(caller(CONTRACTOR), unsent)).toBe('full');
    for (const who of [caller(CONSULTANT), caller(SUBCONTRACTOR), caller(DEVELOPER, true)]) {
      expect(inspectionVisibility(who, unsent)).toBe('hidden');
    }
    expect(inspectionVisibility({ ...caller(OTHER_SUB), mainConsultant: true }, unsent)).toBe(
      'hidden',
    );
  });

  it('keeps_a_redraft_from_the_consultants_and_leaves_the_client_the_status', () => {
    const redraft: InspectionInvolvement = { ...request, redraft: true };
    expect(inspectionVisibility(caller(CONTRACTOR), redraft)).toBe('full');
    expect(inspectionVisibility(caller(DEVELOPER, true), redraft)).toBe('status_and_result');
    expect(inspectionVisibility(caller(CONSULTANT), redraft)).toBe('hidden');
  });

  it('lets_another_main_consultant_read_a_sent_request', () => {
    const reader = { ...caller(OTHER_SUB), mainConsultant: true };
    expect(inspectionVisibility(reader, request)).toBe('read_only');
  });

  it('handles_a_request_with_no_counterpart_and_no_package', () => {
    const bare: InspectionInvolvement = {
      ownerOrgId: CONTRACTOR,
      counterpartOrgId: null,
      packageOrgId: null,
    };
    expect(inspectionVisibility(caller(CONSULTANT), bare)).toBe('hidden');
    expect(inspectionVisibility(caller(CONTRACTOR), bare)).toBe('full');
  });

  it('never_matches_a_null_organisation_column_to_a_caller', () => {
    const bare: InspectionInvolvement = {
      ownerOrgId: CONTRACTOR,
      counterpartOrgId: null,
      packageOrgId: null,
    };
    expect(inspectionVisibility(caller(String(null)), bare)).toBe('hidden');
  });

  it('agrees_with_the_filter_a_repository_applies', () => {
    for (const who of [caller(CONTRACTOR), caller(DEVELOPER, true), caller(OTHER_SUB)]) {
      const filter = visibleInspections(who);
      const viaFilter =
        filter.seesEveryRowStatus ||
        [request.ownerOrgId, request.counterpartOrgId, request.packageOrgId].includes(
          filter.involvedOrgId,
        );
      expect(canSeeInspection(ALLOWED, who, request)).toBe(viaFilter);
    }
  });

  it('builds_the_filter_from_the_callers_organisation_and_side', () => {
    expect(visibleInspections(caller(CONSULTANT))).toEqual({
      involvedOrgId: CONSULTANT,
      seesEveryRowStatus: false,
    });
    expect(visibleInspections(caller(DEVELOPER, true)).seesEveryRowStatus).toBe(true);
  });

  describe('as a narrowing filter ANDed with canView and withScope', () => {
    it('shows_nothing_to_a_user_of_an_involved_organisation_who_is_outside_the_zone_scope', () => {
      const outsideZone = { canView: true, inScope: false } as const;
      expect(inspectionVisibilityWithin(outsideZone, caller(CONTRACTOR), request)).toBe('hidden');
      expect(canSeeInspection(outsideZone, caller(CONTRACTOR), request)).toBe(false);
    });

    it('shows_nothing_without_the_view_permission_even_to_an_involved_organisation', () => {
      const noPermission = { canView: false, inScope: true } as const;
      expect(inspectionVisibilityWithin(noPermission, caller(CONSULTANT), request)).toBe('hidden');
    });

    it('shows_nothing_to_the_client_side_outside_its_scope_or_without_permission', () => {
      expect(
        inspectionVisibilityWithin(
          { canView: true, inScope: false },
          caller(DEVELOPER, true),
          request,
        ),
      ).toBe('hidden');
      expect(
        inspectionVisibilityWithin(
          { canView: false, inScope: true },
          caller(DEVELOPER, true),
          request,
        ),
      ).toBe('hidden');
    });

    it('passes_the_organisation_answer_through_when_permission_and_scope_allow', () => {
      expect(inspectionVisibilityWithin(ALLOWED, caller(CONTRACTOR), request)).toBe('full');
      expect(inspectionVisibilityWithin(ALLOWED, caller(DEVELOPER, true), request)).toBe(
        'status_and_result',
      );
      expect(inspectionVisibilityWithin(ALLOWED, caller(OTHER_SUB), request)).toBe('hidden');
    });
  });
});
