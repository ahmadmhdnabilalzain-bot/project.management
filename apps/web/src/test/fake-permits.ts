/** Synthetic permits to work, in the shapes of `@pm/contracts`. Unit and browser tests. */
import type { PermitChoices, PermitDetail, PermitSummary } from '@pm/contracts';

const id = (n: number) => `0190c7a1-0000-7000-8000-00000000d${String(n).padStart(3, '0')}`;

const PLACE = { id: id(1), code: 'L05', nameEn: 'Level 5', nameAr: 'الطابق الخامس', parents: [] };
const PACKAGE = { id: id(2), code: 'ST-05', nameEn: 'Level 5 slab', nameAr: null, parents: [] };

export const PERMIT_CHOICES: PermitChoices = {
  canCreate: true,
  locations: [PLACE],
  workPackages: [PACKAGE],
  people: [{ userId: id(4), workerId: null, name: 'Sara Welder', employerOrgId: id(3) }],
};

export function permit(over: Partial<PermitDetail> = {}): PermitDetail {
  return {
    id: id(10),
    ref: 'MT1-PTW-0004',
    type: 'hot_works',
    status: 'active',
    usableNow: true,
    locationNodeId: PLACE.id,
    wbsNodeId: PACKAGE.id,
    ownerOrgId: id(3),
    holderName: { en: 'Gulf Build', ar: 'الخليج للبناء' },
    validFrom: '2027-01-02T03:00:00.000Z',
    validTo: '2027-01-02T13:00:00.000Z',
    rowVersion: 7,
    limited: false,
    twoRole: false,
    actions: ['close', 'suspend'],
    description: 'Welding of the stair handrail.',
    lang: 'en',
    holderUserId: id(4),
    issuerUserId: id(5),
    authoriserUserId: null,
    files: {},
    team: [],
    readings: [],
    checks: [{ key: 'rams_attached', passed: true, detail: 'ok' }],
    conflicts: [],
    history: [{ from: null, to: 'requested', at: '2027-01-01T06:00:00.000Z', cause: 'user' }],
    suspendedReason: null,
    renewalRequest: null,
    rejectedReason: null,
    openStep: null,
    ...over,
  };
}

export function permitRow(of: PermitDetail): PermitSummary {
  const { id: permitId, ref, type, status, usableNow, locationNodeId, wbsNodeId } = of;
  const { ownerOrgId, holderName, validFrom, validTo, rowVersion } = of;
  return {
    id: permitId,
    ref,
    type,
    status,
    usableNow,
    locationNodeId,
    wbsNodeId,
    ownerOrgId,
    holderName,
    validFrom,
    validTo,
    rowVersion,
  };
}
