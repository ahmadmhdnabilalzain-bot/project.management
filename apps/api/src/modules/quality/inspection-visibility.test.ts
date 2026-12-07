import { describe, expect, it } from 'vitest';
import {
  canSeeInspection,
  type InspectionCaller,
  type InspectionInvolvement,
  inspectionVisibility,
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
      expect(canSeeInspection(who, request)).toBe(viaFilter);
    }
  });

  it('builds_the_filter_from_the_callers_organisation_and_side', () => {
    expect(visibleInspections(caller(CONSULTANT))).toEqual({
      involvedOrgId: CONSULTANT,
      seesEveryRowStatus: false,
    });
    expect(visibleInspections(caller(DEVELOPER, true)).seesEveryRowStatus).toBe(true);
  });
});
