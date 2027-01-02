import type { IncidentChoices, IncidentDetail } from '@pm/contracts';

const COMPANY = { organisationId: '0c000000-0000-4000-8000-000000000001' };
const PLACE = {
  id: '0c000000-0000-4000-8000-000000000002',
  code: 'B1',
  nameEn: 'Tower',
  nameAr: 'البرج',
  parents: [],
};
const NAME = { en: 'Main Contracting', ar: 'المقاولات الرئيسية' };

export const INCIDENT_CHOICES: IncidentChoices = {
  locations: [PLACE],
  workPackages: [],
  companies: [{ ...COMPANY, name: NAME }],
};

/** An injury with one case, as the reporting company reads it. */
export function incident(changes: Partial<IncidentDetail> = {}): IncidentDetail {
  return {
    id: '0c000000-0000-4000-8000-000000000003',
    ref: 'MT1-INC-0002',
    status: 'reported',
    class: null,
    occurrenceType: null,
    reportedKind: 'injury',
    occurredAt: '2027-03-04T05:30:00.000Z',
    locationNodeId: PLACE.id,
    location: PLACE,
    ownerOrgId: COMPANY.organisationId,
    ownerName: NAME,
    workStopped: true,
    personsInjured: 1,
    hasCost: false,
    lostDaysTotal: 0,
    workResumedAt: null,
    closedAt: null,
    sharedSummary: 'A minor cut on the steel area.',
    summaryLanguage: 'en',
    rowVersion: 1,
    wbsNodeId: null,
    summary: 'A worker cut a hand on a steel offcut.',
    reportedOnBehalfOf: null,
    potentialSeverity: null,
    reportedAt: '2027-03-04T06:00:00.000Z',
    reportedBy: '0c000000-0000-4000-8000-000000000004',
    cases: [
      {
        id: '0c000000-0000-4000-8000-000000000005',
        caseNo: 1,
        employerOrgId: COMPANY.organisationId,
        employerName: NAME,
        tradeId: null,
        injuryClass: null,
        lostDays: 0,
      },
    ],
    ...changes,
  };
}
