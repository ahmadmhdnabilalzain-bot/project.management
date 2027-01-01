/** Synthetic non-conformance reports, in the shapes of `@pm/contracts`. Unit and browser tests. */
import type { NcrChoices, NcrCost, NcrDetail, NcrSummary } from '@pm/contracts';

const id = (n: number) => `0190c7a1-0000-7000-8000-0000000006${String(n).padStart(2, '0')}`;

const PLACE = {
  id: id(1),
  code: 'L05',
  nameEn: 'Level 5',
  nameAr: 'الطابق الخامس',
  parents: [{ code: 'B1', nameEn: 'Tower', nameAr: 'البرج' }],
};
const WORK = { id: id(2), code: 'CON', nameEn: 'Concrete works', nameAr: null, parents: [] };
const CONTRACTOR = { nameEn: 'Gulf Build', nameAr: 'الخليج للبناء' };
const CONSULTANT = { nameEn: 'Harbour Consult', nameAr: null };
export const NCR_SUB = { id: id(11), nameEn: 'Dune Concrete', nameAr: null, signsIn: false };
export const NCR_MAINS = [
  { id: id(12), ...CONTRACTOR },
  { id: id(13), nameEn: 'Coast Build', nameAr: null },
];
export const REJECTED = {
  id: id(14),
  ref: 'TWR-WIR-0003',
  disciplineCode: 'CIVIL',
  locationNodeId: PLACE.id,
  wbsNodeId: WORK.id,
  ownerOrgId: id(12),
};

export const NCR_CHOICES: NcrChoices = {
  canCreate: true,
  disciplines: ['CIVIL'],
  anyDiscipline: false,
  locations: [PLACE],
  workPackages: [WORK],
  companies: [NCR_SUB, { id: id(12), ...CONTRACTOR, signsIn: true }],
  mainContractors: NCR_MAINS,
  rejectedInspections: [REJECTED],
};

export const ncr = (changes: Partial<NcrDetail> = {}): NcrDetail => ({
  id: id(3),
  ref: 'TWR-NCR-0004',
  status: 'issued',
  severity: 'major',
  category: 'Concrete',
  disciplineCode: 'CIVIL',
  locationNodeId: PLACE.id,
  location: PLACE,
  responsibleOrgId: id(12),
  responsibleName: CONTRACTOR,
  issuerOrgId: id(20),
  causesDelay: false,
  delayDaysEstimate: null,
  costState: 'none',
  hasCost: false,
  dueAt: '2027-01-04T06:00:00.000Z',
  rowVersion: 2,
  sourceKind: 'observation',
  sourceRequestId: null,
  sourceRef: null,
  description: 'Honeycombing on the column face.',
  lang: 'en',
  wbsNodeId: null,
  workPackage: null,
  affectedWbsNodeId: null,
  affectedWorkPackage: null,
  affectedLocationNodeId: null,
  affectedLocation: null,
  issuerName: CONSULTANT,
  respondingOrgId: id(12),
  respondingName: CONTRACTOR,
  disposition: null,
  issuedAt: '2027-01-01T06:00:00.000Z',
  voidReason: null,
  responses: [],
  rectifiedAt: null,
  rectificationNote: null,
  reinspectionRequestId: null,
  reinspectionRef: null,
  reinspectionOptions: [],
  closedAt: null,
  effectivenessCheckedAt: null,
  effectivenessNote: null,
  noContractBasis: null,
  noContractReason: null,
  costDecidedAt: null,
  actions: [],
  openStep: null,
  ...changes,
});

export const ncrResponse = (
  changes: Partial<NcrDetail['responses'][number]> = {},
): NcrDetail['responses'][number] => ({
  cycleNo: 1,
  capaRef: 'TWR-CAPA-0001',
  rootCauseCategory: 'workmanship',
  rootCauseNarrative: 'The concrete was not vibrated enough.',
  proposedDisposition: 'repair',
  correctiveAction: 'Break out and make good.',
  preventiveAction: 'Brief the pouring gang.',
  actionDueOn: '2027-01-31',
  lang: 'en',
  submittedAt: '2027-01-02T06:00:00.000Z',
  decision: null,
  decidedAt: null,
  decisionComment: null,
  ...changes,
});

export const NCR_COST: NcrCost = {
  contractId: id(30),
  decision: 'estimated',
  noChargeBasis: null,
  reason: 'Rework of two columns.',
  estimatedCostMinor: 125_050,
  currency: 'AED',
  decidedAt: '2027-01-03T06:00:00.000Z',
};

export const ncrRow = (record: NcrDetail): NcrSummary => ({
  id: record.id,
  ref: record.ref,
  status: record.status,
  severity: record.severity,
  category: record.category,
  disciplineCode: record.disciplineCode,
  locationNodeId: record.locationNodeId,
  location: record.location,
  responsibleOrgId: record.responsibleOrgId,
  responsibleName: record.responsibleName,
  issuerOrgId: record.issuerOrgId,
  causesDelay: record.causesDelay,
  delayDaysEstimate: record.delayDaysEstimate,
  costState: record.costState,
  hasCost: record.hasCost,
  dueAt: record.dueAt,
  rowVersion: record.rowVersion,
});
