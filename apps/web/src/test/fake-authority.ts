/** Synthetic authority records, in the shapes of `@pm/contracts`. Unit and browser tests. */
import type {
  AuthorityChoices,
  AuthorityGateList,
  AuthorityPenalty,
  AuthorityPenaltyAmount,
  AuthorityRequirement,
  AuthorityVisitDetail,
} from '@pm/contracts';

const id = (n: number) => `0190c7a1-0000-7000-8000-00000000d${String(n).padStart(3, '0')}`;

const CONTRACTOR = id(1);
const CONSULTANT = id(2);
const PLACE = {
  id: id(3),
  code: 'L03',
  nameEn: 'Level 3',
  nameAr: 'الطابق الثالث',
  parents: [{ code: 'B1', nameEn: 'Tower', nameAr: 'البرج' }],
};

export const AUTHORITY_CHOICES: AuthorityChoices = {
  companies: [
    {
      id: CONTRACTOR,
      nameEn: 'Gulf Build',
      nameAr: 'الخليج للبناء',
      partyTypes: ['main_contractor'],
      isActive: true,
    },
    {
      id: CONSULTANT,
      nameEn: 'Harbour Consult',
      nameAr: null,
      partyTypes: ['lead_consultant'],
      isActive: true,
    },
  ],
  locations: [PLACE],
  authorityKeys: ['demo.municipality'],
};

export const requirement = (over: Partial<AuthorityRequirement> = {}): AuthorityRequirement => ({
  id: id(10),
  ref: 'AUR-CT1-0004',
  requirementKey: 'demo.building_permit',
  title: { en: 'Building permit', ar: 'رخصة البناء' },
  authorityKey: 'demo.municipality',
  kind: 'permit',
  evidenceKind: 'document',
  stage: 'BC',
  gate: 'site_start',
  ruleStatus: 'required',
  state: 'missing',
  applicability: 'applies',
  applicabilityReason: null,
  obtainedByPartyType: 'main_contractor',
  obtainedByOrgId: CONTRACTOR,
  obtainedByOrgName: 'Gulf Build',
  waiverPending: false,
  waiverReason: null,
  waiverStep: null,
  referenceRequired: true,
  needsAcceptance: true,
  validityMonths: null,
  dependsOn: [],
  source: { title: 'Demo building code', link: 'https://example.com/code', verified: false },
  currentDocument: null,
  documentInForce: null,
  may: {
    upload: true,
    accept: false,
    answerApplicability: true,
    assignObtainer: false,
    requestWaiver: false,
  },
  rowVersion: 3,
  ...over,
});

export const GATES: AuthorityGateList = {
  items: [
    {
      gate: 'site_start',
      state: 'blocked',
      coverage: 'partial',
      counts: {
        missing: 2,
        expired: 0,
        openActions: 0,
        unanswered: 0,
        unassigned: 1,
        waived: 0,
      },
      items: [],
    },
  ],
};

export const visit = (over: Partial<AuthorityVisitDetail> = {}): AuthorityVisitDetail => ({
  id: id(20),
  ref: 'AIN-CT1-0001',
  authorityKey: 'demo.municipality',
  authorityKind: 'municipality',
  inspectionType: 'fire_systems_installation',
  inspectionTypeNote: null,
  initiator: 'requested',
  status: 'result_recorded',
  result: 'failed',
  resultReason: null,
  resultRecordedAt: '2026-12-02T07:00:00.000Z',
  authorityReference: null,
  reportAttachmentId: id(21),
  scheduledStart: '2026-12-02T06:00:00.000Z',
  scheduledEnd: null,
  windowStart: null,
  windowEnd: null,
  reportOverdue: false,
  hostOrgId: CONTRACTOR,
  locationNodeId: PLACE.id,
  requirementId: null,
  originalInspectionId: null,
  chainRootId: id(20),
  attemptNo: 1,
  cancelReason: null,
  openActionCount: 1,
  rowVersion: 5,
  may: {
    schedule: false,
    markHeld: false,
    recordResult: false,
    cancel: false,
    reinspect: false,
    addAttendee: false,
  },
  takeOverOrgIds: [],
  attendees: [],
  actions: [
    {
      id: id(22),
      inspectionId: id(20),
      text: 'Seal the riser openings.',
      language: 'en',
      severity: 'minor',
      assignedOrgId: CONTRACTOR,
      assignedUserId: null,
      dueOn: '2027-02-01',
      status: 'open',
      overdue: false,
      doneAt: null,
      closedAt: null,
      rowVersion: 2,
      may: { done: true, close: false, reopen: false },
    },
  ],
  ...over,
});

export const penalty = (may: Partial<AuthorityPenalty['may']> = {}): AuthorityPenalty => ({
  id: id(30),
  ref: 'APN-CT1-0001',
  inspectionId: id(20),
  authorityKey: 'demo.municipality',
  kind: 'fine',
  status: 'notified',
  statusReason: null,
  issuedOn: '2026-12-03',
  issuedToOrgId: CONTRACTOR,
  responsibleOrgId: CONTRACTOR,
  cause: 'No edge protection on level 3.',
  legalBasisText: null,
  effectFrom: null,
  effectTo: null,
  noticeAttachmentId: id(31),
  amountRecorded: true,
  rowVersion: 1,
  may: { changeStatus: false, recordAmount: false, readAmount: false, ...may },
});

export const AMOUNT: AuthorityPenaltyAmount = {
  penaltyId: id(30),
  amountMinor: 7_351_912,
  currency: 'AED',
  receiptNo: null,
  paidOn: null,
  rowVersion: 1,
};
