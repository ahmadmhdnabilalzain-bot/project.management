import type { CloseoutItemDetail, HandoverMeter, TocDetail } from '@pm/contracts';
import { COMPANY, SECOND_COMPANY } from './support';

/** Synthetic handover records only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const contractor = { ...COMPANY, nameAr: 'خليج للبناء' };
const consultant = { ...SECOND_COMPANY, nameAr: 'ميناء للاستشارات' };

export const ITEM: CloseoutItemDetail = {
  id: id('0b001'),
  ref: 'COP-0001',
  category: 'om_manual',
  titleEn: 'Operation and maintenance manual of the chilled water pumps and their controls',
  titleAr: 'دليل تشغيل وصيانة مضخات المياه المبردة وأجهزة التحكم',
  systemLabel: null,
  disciplineCode: null,
  provider: contractor,
  namedCompany: null,
  reviewer: consultant,
  required: true,
  status: 'in_review',
  dueOn: '2027-03-01',
  overdue: false,
  currentRoundNo: 1,
  notApplicableReason: null,
  rowVersion: 2,
  actions: ['request_waiver'],
  rounds: [
    {
      roundNo: 1,
      submittedBy: contractor,
      submittedAt: '2027-01-04T08:00:00.000Z',
      note: 'First issue.',
      outcome: 'pending',
      decidedAt: null,
      comment: null,
      manifestSha256: 'a'.repeat(64),
      files: [{ attachmentId: id('0b101'), drawingRevisionId: null, name: 'pump-manual.pdf' }],
    },
  ],
  dueChanges: [],
  review: { stepId: id('0b201'), rowVersion: 1 },
  waivers: [],
  waiverDecision: null,
  reopenings: [],
  dueRequests: [],
  dueDateDecision: null,
};

export const METER: HandoverMeter = {
  readinessBp: 4250,
  blockingCount: 2,
  waivedUnits: 0,
  state: 'in_progress',
  components: {
    authority: { applicable: true, met: 0, total: 1 },
    package: { applicable: true, met: 3, total: 8 },
    quality: { applicable: false, met: 0, total: 0 },
  },
  warnings: ['authority_outputs_unverified'],
  blocking: [
    {
      component: 'package',
      kind: 'closeout_item',
      recordId: ITEM.id,
      attestation: null,
      ref: ITEM.ref,
      titleEn: ITEM.titleEn,
      titleAr: ITEM.titleAr,
      state: 'in_review',
      heldByRole: 'reviewer',
      heldBy: consultant,
      dueOn: ITEM.dueOn,
    },
    {
      component: 'authority',
      kind: 'attestation',
      recordId: null,
      attestation: 'authority_outputs',
      ref: null,
      titleEn: null,
      titleAr: null,
      state: 'unmet',
      heldByRole: 'employer',
      heldBy: null,
      dueOn: null,
    },
  ],
  truncated: false,
};

export const CERTIFICATE: TocDetail = {
  id: id('0b301'),
  ref: 'TOC-0001',
  status: 'under_inspection',
  issuerKind: 'engineer',
  issuer: consultant,
  roundNo: 1,
  requestedBy: contractor,
  requestedAt: '2027-01-10T08:00:00.000Z',
  completionDate: '2027-01-08',
  completionCorrectedAt: null,
  conditions: 'External planting is completed in the first planting season.',
  certifiedAt: null,
  certifiedBy: null,
  rowVersion: 3,
  actions: ['record_completion'],
  outstanding: [{ recordId: ITEM.id, ref: ITEM.ref, status: ITEM.status, owner: contractor }],
  step: { stepId: id('0b401'), stepKey: 'inspect', rowVersion: 1 },
};
