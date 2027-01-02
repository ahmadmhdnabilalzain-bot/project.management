/** Synthetic inspection requests, in the shapes of `@pm/contracts`. Unit and browser tests. */
import type { InspectionChoices, InspectionDetail, InspectionSummary } from '@pm/contracts';

const id = (n: number) => `0190c7a1-0000-7000-8000-00000000c${String(n).padStart(3, '0')}`;

const PLACE = {
  id: id(1),
  code: 'L05',
  nameEn: 'Level 5',
  nameAr: 'الطابق الخامس',
  parents: [{ code: 'B1', nameEn: 'Tower', nameAr: 'البرج' }],
};
const PACKAGE = {
  id: id(2),
  code: 'ST-05',
  nameEn: 'Level 5 slab',
  nameAr: 'بلاطة الطابق الخامس',
  parents: [{ code: 'ST', nameEn: 'Structure', nameAr: 'الأعمال الإنشائية' }],
};
const CONTRACTOR = { nameEn: 'Gulf Build', nameAr: 'الخليج للبناء' };
const CONSULTANT = { nameEn: 'Harbour Consult', nameAr: null };

export const CHOICES: InspectionChoices = {
  canCreate: true,
  disciplines: ['CIVIL', 'MEP'],
  anyDiscipline: false,
  locations: [PLACE],
  workPackages: [PACKAGE],
};

const checklist = (inspector: 'unanswered' | 'yes'): InspectionDetail['checklist'] =>
  [
    ['approved_drawings', 'The work follows the approved drawings', 'العمل مطابق للمخططات'],
    ['approved_materials', 'The materials are the approved ones', 'المواد هي المعتمدة'],
    ['area_ready', 'The area is clean, safe and reachable', 'الموقع نظيف وآمن'],
  ].map(([itemKey = '', textEn = '', textAr = '']) => ({
    itemKey,
    textEn,
    textAr,
    mandatory: true,
    requesterAnswer: 'yes',
    requesterNaReason: null,
    inspectorAnswer: inspector,
    inspectorNaReason: null,
    inspectorComment: null,
  }));

const slot = (kind: 'requested' | 'accepted') => ({
  kind,
  startsAt: '2027-01-05T05:00:00.000Z',
  endsAt: '2027-01-05T06:00:00.000Z',
  byOrgId: id(3),
  at: '2026-12-22T08:00:00.000Z',
});

export function inspection(changes: Partial<InspectionDetail> = {}): InspectionDetail {
  return {
    id: id(10),
    ref: 'MT1-WIR-ST-0012',
    status: 'scheduled',
    disciplineCode: 'structure',
    wbsNodeId: PACKAGE.id,
    locationNodeId: PLACE.id,
    location: PLACE,
    workPackage: PACKAGE,
    ownerOrgId: id(3),
    ownerName: CONTRACTOR,
    counterpartOrgId: id(4),
    counterpartName: CONSULTANT,
    attemptId: '0190c7a1-0000-7000-8000-00000000d001',
    attemptNo: 1,
    scheduledFor: '2027-01-05T05:00:00.000Z',
    rowVersion: 4,
    noItpReason: 'Slab pour at level five, before the concrete.',
    notes: null,
    cancelReason: null,
    lang: 'en',
    result: null,
    isInvolved: true,
    isStatusOnly: false,
    checklist: checklist('unanswered'),
    slots: [slot('requested'), slot('accepted')],
    commentActions: [],
    openStep: null,
    actions: [],
    decisions: [],
    ...changes,
  };
}

/** What each of the three parties is shown of one scheduled request. */
export const SEEN_BY = {
  contractor: inspection({ actions: ['cancel'] }),
  consultant: inspection({
    actions: ['answer', 'draftActions'],
    openStep: {
      stepId: id(20),
      rowVersion: 1,
      outcomes: ['approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected'],
    },
  }),
  client: inspection({
    isInvolved: false,
    isStatusOnly: true,
    checklist: [],
    slots: [],
    noItpReason: null,
  }),
};

export const summary = (record: InspectionDetail): InspectionSummary => ({
  id: record.id,
  ref: record.ref,
  status: record.status,
  disciplineCode: record.disciplineCode,
  wbsNodeId: record.wbsNodeId,
  locationNodeId: record.locationNodeId,
  location: record.location,
  workPackage: record.workPackage,
  ownerOrgId: record.ownerOrgId,
  ownerName: record.ownerName,
  counterpartOrgId: record.counterpartOrgId,
  attemptNo: record.attemptNo,
  scheduledFor: record.scheduledFor,
  rowVersion: record.rowVersion,
});

export const DELIVERY: NonNullable<InspectionDetail['material']> = {
  materialSubmittalId: id(30),
  submittal: { ref: 'MT1-MAS-ST-0004', mayOpen: true },
  noMasReason: null,
  brand: 'Al Noor',
  model: null,
  batchOrHeatNo: null,
  quantity: 12.5,
  uom: 'm3',
  poRef: 'PO-7',
  deliveryRef: null,
  damageFound: false,
  damageNotes: null,
};

export const MATERIAL_CHOICES: InspectionChoices = {
  ...CHOICES,
  materialSubmittals: [
    { id: id(30), ref: 'MT1-MAS-ST-0004', titleEn: 'Washed sand', titleAr: null, revisionNo: 2 },
  ],
};

export const materialInspection = (changes: Partial<InspectionDetail> = {}): InspectionDetail =>
  inspection({ ref: 'MT1-MIR-ST-0003', material: DELIVERY, ...changes });
