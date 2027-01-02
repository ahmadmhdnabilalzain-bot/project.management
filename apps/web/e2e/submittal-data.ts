import type { AttachmentResponse, SubmittalDetail } from '@pm/contracts';

/** Synthetic submittals for the fake API: one to decide, one still a draft. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

const step = (
  tail: string,
  stageIndex: number,
  organisationName: string,
  changes: Partial<SubmittalDetail['reviewSteps'][number]>,
): SubmittalDetail['reviewSteps'][number] => ({
  stepId: id(tail),
  stepKey: tail,
  stageIndex,
  status: 'pending',
  organisationId: id('0000b'),
  organisationName,
  outcome: null,
  outcomeCode: null,
  comment: null,
  openedAt: null,
  dueAt: null,
  decidedAt: null,
  rowVersion: 1,
  signatureRequired: false,
  choices: [],
  ...changes,
});

const file = (
  tail: string,
  filename: string,
  status: AttachmentResponse['status'],
): AttachmentResponse => ({
  id: id(tail),
  projectId: id('000f1'),
  recordType: 'submittal_revision',
  recordId: id('0f201'),
  filename,
  contentType: 'application/pdf',
  sizeBytes: 48_000,
  refusalReason: null,
  status,
  createdAt: '2026-12-01T06:00:00.000Z',
});

/** The sheet under review, then a draft's uploads: ready, still being checked, refused. */
export const FILES: readonly AttachmentResponse[] = [
  { ...file('0a010', 'MT-SHD-AR-021 level 5 layout.pdf', 'clean'), recordId: id('0f302') },
  file('0a001', 'MT-ST-L05-110 reinforcement layout.pdf', 'clean'),
  file('0a002', 'compliance-statement.pdf', 'quarantined'),
  file('0a003', 'supplier-leaflet.pdf', 'infected'),
];

export const TOWER_LOCATION_ID = '0190c7a1-0000-7000-8000-00000000c002';
export const LOCATIONS = [
  {
    id: '0190c7a1-0000-7000-8000-00000000c001',
    code: 'P7',
    nameEn: 'Plot 7',
    nameAr: 'القطعة ٧',
    parentId: null,
    level: 1,
  },
  {
    id: TOWER_LOCATION_ID,
    code: 'T1',
    nameEn: 'Residential tower one',
    nameAr: 'البرج السكني الأول',
    parentId: '0190c7a1-0000-7000-8000-00000000c001',
    level: 2,
  },
];

export function submittals(language: 'en' | 'ar'): readonly SubmittalDetail[] {
  const company = language === 'ar' ? 'الخليج للتصميم' : 'Gulf Design';
  const contractor = language === 'ar' ? 'الخليج للبناء' : 'Gulf Build';
  const tile: SubmittalDetail = {
    id: id('0f001'),
    ref: 'MT-MAS-AR-014',
    kind: 'mas',
    state: 'in_review',
    workMayProceed: false,
    outcome: null,
    outcomeCode: null,
    revisionId: id('0f102'),
    revisionNo: 1,
    titleEn: 'Porcelain floor tile to lift lobbies',
    titleAr: 'بلاط بورسلين لردهات المصاعد',
    specSection: '09 30 13',
    countryOfOrigin: 'ES',
    activityNodeId: null,
    sampleDescription: null,
    drawingRef: null,
    disciplineCode: 'AR',
    wbsNodeId: null,
    workPackage: {
      code: 'AR-05',
      nameEn: 'Level 5 finishes',
      nameAr: 'تشطيبات الطابق الخامس',
      parents: [{ code: 'AR', nameEn: 'Architecture', nameAr: 'الأعمال المعمارية' }],
    },
    locationNodeId: TOWER_LOCATION_ID,
    location: {
      code: 'T1',
      nameEn: 'Residential tower one',
      nameAr: 'البرج السكني الأول',
      parents: [{ code: 'P7', nameEn: 'Plot 7', nameAr: 'القطعة ٧' }],
    },
    subcontractorOrganisationId: null,
    subcontractorOrganisationName: null,
    ownerOrganisationId: id('0000a'),
    ownerOrganisationName: contractor,
    handlerUserId: null,
    reviewDueOn: null,
    resubmissionDueOn: null,
    proposedResubmissionOn: null,
    reviewSteps: [
      step('0e001', 0, contractor, {
        status: 'decided',
        outcome: 'approved',
        outcomeCode: 'A',
        comment:
          language === 'ar'
            ? 'المقاس واللون مطابقان للمواصفات.'
            : 'Size and colour match the specification.',
        decidedAt: '2026-12-13T06:00:00.000Z',
      }),
      step('0e002', 1, company, {
        status: 'open',
        dueAt: '2026-12-28T06:00:00.000Z',
        rowVersion: 2,
        choices: [
          { outcome: 'approved', outcomeCode: 'A', commentRequired: false },
          { outcome: 'approved_with_comments', outcomeCode: 'B', commentRequired: true },
          { outcome: 'revise_and_resubmit', outcomeCode: 'C', commentRequired: true },
          { outcome: 'rejected', outcomeCode: 'D', commentRequired: true },
        ],
      }),
    ],
    actions: [],
    rowVersion: 5,
    createdAt: '2026-12-01T06:00:00.000Z',
    updatedAt: '2026-12-13T06:00:00.000Z',
    files: [],
    reviewSheets: [],
    stampedFiles: [],
    revisions: [
      {
        id: id('0f102'),
        revisionNo: 1,
        state: 'in_review',
        outcome: null,
        outcomeCode: null,
        submittedAt: '2026-12-12T06:00:00.000Z',
        reviewDueOn: null,
        resubmissionDueOn: null,
      },
      {
        id: id('0f101'),
        revisionNo: 0,
        state: 'returned',
        outcome: 'revise_and_resubmit',
        outcomeCode: 'C',
        submittedAt: '2026-12-02T06:00:00.000Z',
        reviewDueOn: null,
        resubmissionDueOn: null,
      },
    ],
  };
  const draft: SubmittalDetail = {
    ...tile,
    id: id('0f002'),
    ref: null,
    kind: 'shop_drawing',
    state: 'draft',
    revisionNo: 0,
    titleEn: 'Level 5 slab reinforcement',
    titleAr: 'تسليح بلاطة الطابق الخامس',
    specSection: '03 20 00',
    countryOfOrigin: null,
    activityNodeId: null,
    sampleDescription: null,
    drawingRef: 'MT-ST-L05-110',
    disciplineCode: 'ST',
    revisionId: id('0f201'),
    reviewSteps: [],
    actions: ['edit', 'submit', 'withdraw'],
    files: [
      { attachmentId: id('0a001'), role: 'primary', copyState: 'pending', copyFailureCode: null },
      {
        attachmentId: id('0a002'),
        role: 'compliance_statement',
        copyState: 'pending',
        copyFailureCode: null,
      },
    ],
    reviewSheets: [],
    stampedFiles: [],
    revisions: [
      {
        id: id('0f201'),
        revisionNo: 0,
        state: 'draft',
        outcome: null,
        outcomeCode: null,
        submittedAt: null,
        reviewDueOn: null,
        resubmissionDueOn: null,
      },
    ],
  };
  // The signed-in company is the consultant here: its step is the open one.
  const reviewer = id('0000a');
  const contractorId = id('0000b');
  const sheet: SubmittalDetail = {
    ...tile,
    id: id('0f003'),
    ref: 'MT-SHD-AR-021',
    kind: 'shop_drawing',
    titleEn: 'Level 5 toilet block layout',
    titleAr: 'مخطط دورات المياه في الطابق الخامس',
    specSection: '10 21 13',
    countryOfOrigin: null,
    activityNodeId: null,
    sampleDescription: null,
    drawingRef: 'MT-AR-L05-202',
    revisionId: id('0f302'),
    ownerOrganisationId: contractorId,
    reviewSteps: [
      step('0e011', 0, contractor, {
        status: 'decided',
        organisationId: contractorId,
        outcome: 'approved',
        outcomeCode: 'A',
        comment:
          language === 'ar'
            ? 'تم التحقق من المقاسات على الموقع.'
            : 'Dimensions checked against the site survey.',
        openedAt: '2026-12-02T06:00:00.000Z',
        decidedAt: '2026-12-04T06:00:00.000Z',
      }),
      step('0e012', 1, company, {
        status: 'open',
        organisationId: reviewer,
        openedAt: '2026-12-04T06:00:00.000Z',
        dueAt: '2026-12-16T06:00:00.000Z',
        rowVersion: 2,
        choices: tile.reviewSteps[1]?.choices ?? [],
      }),
    ],
    files: [
      { attachmentId: id('0a010'), role: 'primary', copyState: 'ready', copyFailureCode: null },
    ],
    reviewSheets: [],
    stampedFiles: [],
    revisions: [
      {
        id: id('0f302'),
        revisionNo: 1,
        state: 'in_review',
        outcome: null,
        outcomeCode: null,
        submittedAt: '2026-12-02T06:00:00.000Z',
        reviewDueOn: null,
        resubmissionDueOn: null,
      },
    ],
  };
  const waiting: SubmittalDetail = {
    ...tile,
    ownerOrganisationId: contractorId,
    reviewSteps: tile.reviewSteps.map((entry) =>
      entry.status === 'open'
        ? {
            ...entry,
            organisationId: reviewer,
            openedAt: '2026-12-13T06:00:00.000Z',
            dueAt: '2026-12-28T06:00:00.000Z',
          }
        : { ...entry, organisationId: contractorId },
    ),
  };
  return [sheet, waiting, draft];
}
