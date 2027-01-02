/** Synthetic snags, in the shapes of `@pm/contracts`. Unit and browser tests. */
import type { SnagChoices, SnagDetail, SnagSummary } from '@pm/contracts';

const id = (n: number) => `0190c7a1-0000-7000-8000-0000000005${String(n).padStart(2, '0')}`;

const PLACE = {
  id: id(1),
  code: 'L05',
  nameEn: 'Level 5',
  nameAr: 'الطابق الخامس',
  parents: [{ code: 'B1', nameEn: 'Tower', nameAr: 'البرج' }],
};
const CONTRACTOR = { nameEn: 'Gulf Build', nameAr: 'الخليج للبناء' };
export const SUB = { id: id(11), nameEn: 'Dune Tiling', nameAr: 'دون للبلاط', signsIn: false };
export const MAINS = [
  { id: id(12), ...CONTRACTOR },
  { id: id(13), nameEn: 'Coast Build', nameAr: null },
];

export const SNAG_CHOICES: SnagChoices = {
  canLog: true,
  disciplines: ['CIVIL', 'MEP'],
  anyDiscipline: false,
  locations: [PLACE],
  companies: [SUB, { id: id(12), ...CONTRACTOR, signsIn: true }],
  mainContractors: MAINS,
};

export const ROUND = {
  id: id(2),
  nameEn: 'First round',
  nameAr: 'الجولة الأولى',
  scopeLocationNodeId: PLACE.id,
  location: PLACE,
};

export const snag = (changes: Partial<SnagDetail> = {}): SnagDetail => ({
  id: id(3),
  ref: 'TWR-SNG-0007',
  snagListId: ROUND.id,
  status: 'open',
  title: 'Cracked tile at the lift lobby',
  locationNodeId: PLACE.id,
  location: PLACE,
  disciplineCode: 'CIVIL',
  priority: 2,
  criticality: 'normal',
  dueOn: null,
  assignedOrgId: null,
  assignedName: null,
  rowVersion: 1,
  description: null,
  lang: 'en',
  ownerOrgId: id(20),
  ownerName: { nameEn: 'Harbour Consult', nameAr: null },
  fixingOrgId: null,
  fixingName: null,
  loggedAt: '2027-01-01T06:00:00.000Z',
  rectifiedAt: null,
  verifiedAt: null,
  acceptedAt: null,
  waivedAt: null,
  waivedReason: null,
  history: [{ from: null, to: 'open', at: '2027-01-01T06:00:00.000Z', comment: null }],
  actions: [],
  openStep: null,
  ...changes,
});

export const snagRow = (record: SnagDetail): SnagSummary => ({
  id: record.id,
  ref: record.ref,
  snagListId: record.snagListId,
  status: record.status,
  title: record.title,
  locationNodeId: record.locationNodeId,
  location: record.location,
  disciplineCode: record.disciplineCode,
  priority: record.priority,
  criticality: record.criticality,
  dueOn: record.dueOn,
  assignedOrgId: record.assignedOrgId,
  assignedName: record.assignedName,
  rowVersion: record.rowVersion,
});
