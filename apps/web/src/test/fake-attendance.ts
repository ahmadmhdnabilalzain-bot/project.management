import {
  absentRoute,
  headcountRoute,
  lateRoute,
  musterRoute,
  presenceRoute,
  gateLocationsRoute,
  listDevicesRoute,
  type AttendanceDeviceResponse,
  reviewQueueRoute,
  type Absent,
  type AttendanceEvent,
  type Headcount,
  type Late,
  type Muster,
  type Presence,
  type Present,
  type ReviewEntry,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { OTHER_ORGANISATION_ID, TEST_ORGANISATION_ID } from './fake-ids';

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const attendanceHeadcount = (changes: Partial<Headcount> = {}): Headcount => ({
  day: '2026-03-02',
  companies: [
    {
      organisationId: TEST_ORGANISATION_ID,
      nameEn: 'Gulf Build',
      nameAr: 'الخليج للبناء',
      deployed: 12,
      onSiteNow: 9,
      presentToday: 11,
      trades: [
        { tradeCode: 'mason', nameEn: 'Mason', nameAr: 'بنّاء', deployed: 8 },
        { tradeCode: null, nameEn: null, nameAr: null, deployed: 4 },
      ],
    },
    {
      organisationId: OTHER_ORGANISATION_ID,
      nameEn: 'Cool Air MEP',
      nameAr: 'التكييف البارد',
      deployed: 6,
      onSiteNow: null,
      presentToday: 5,
      trades: [{ tradeCode: 'mason', nameEn: 'Mason', nameAr: 'بنّاء', deployed: 6 }],
    },
  ],
  others: null,
  total: { deployed: 18, onSiteNow: 9, presentToday: 16 },
  incomplete: false,
  asOf: '2026-03-02T05:15:00.000Z',
  presenceIncomplete: true,
  own: { onSiteNow: 9, presentToday: 11 },
  ...changes,
});

export const present = (changes: Partial<Present> = {}): Present => ({
  eventId: id('0e001'),
  workerReference: 'W-1',
  person: { workerId: id('0f001'), fullName: 'Synthetic Person One' },
  employerOrganisationId: TEST_ORGANISATION_ID,
  deviceId: id('0d001'),
  deviceName: 'Main gate',
  since: '2026-03-02T03:00:00.000Z',
  assurance: 'device_verified',
  ...changes,
});

export const gate = (changes: Partial<Muster['gates'][number]> = {}) => ({
  deviceId: id('0d001'),
  name: 'Main gate',
  lastReceivedAt: '2026-03-02T05:18:00.000Z',
  silent: false,
  ...changes,
});

export const handEntry = (changes: Partial<AttendanceEvent> = {}): AttendanceEvent => ({
  id: id('0e009'),
  source: 'hand',
  deviceId: null,
  workerReference: id('0f001'),
  person: { workerId: id('0f001'), fullName: 'Synthetic Person One' },
  employerOrganisationId: TEST_ORGANISATION_ID,
  direction: 'out',
  verificationMethod: 'manual',
  deviceTime: '2026-03-02T13:00:00.000Z',
  receivedAt: '2026-03-02T13:05:00.000Z',
  verification: 'unverified',
  unverifiedReason: 'MANUAL_PENDING_COSIGN',
  entryReason: 'FORGOT_TO_SWIPE',
  correctsEventId: null,
  decision: null,
  effectiveState: 'unverified',
  ...changes,
});

export const reviewEntry = (changes: Partial<ReviewEntry> = {}): ReviewEntry => ({
  ...handEntry(),
  typedByYou: false,
  ...changes,
});

export const device = (
  changes: Partial<AttendanceDeviceResponse> = {},
): AttendanceDeviceResponse => ({
  id: id('0d001'),
  projectId: '20000000-0000-4000-8000-000000000001',
  locationId: id('0a001'),
  kind: 'turnstile',
  status: 'pending',
  mode: 'unattended',
  credentialClass: 'vendor_hmac',
  lastSeq: 0,
  rejectedScans: 0,
  isSimulated: false,
  name: 'Main gate',
  ownerOrganisationId: TEST_ORGANISATION_ID,
  ownerActive: true,
  enrolledBy: id('0c001'),
  approvedBy: null,
  approvedAt: null,
  suspendedAt: null,
  suspendReason: null,
  revokedAt: null,
  revokeReason: null,
  rowVersion: 3,
  createdAt: '2026-03-01T05:00:00.000Z',
  updatedAt: '2026-03-01T05:00:00.000Z',
  ...changes,
});

const stranger = present({
  eventId: id('0e002'),
  person: null,
  employerOrganisationId: OTHER_ORGANISATION_ID,
  deviceId: null,
  deviceName: null,
});

export interface FakeAttendance {
  headcount?: Headcount;
  presence?: Presence;
  muster?: Muster;
  late?: Late;
  absent?: Absent;
  queue?: readonly ReviewEntry[];
  devices?: readonly AttendanceDeviceResponse[];
  /** The decision is refused with this problem code. */
  refuseDecision?: { readonly status: number; readonly code: string };
  /** The first registration gets no answer, as when the line drops. */
  loseFirstEnrol?: boolean;
  /** The place list goes on past the page given. */
  morePlaces?: boolean;
  /** Every route of the feature answers this instead. */
  refuse?: number;
}

export function fakeAttendance(server: FakeAttendance = {}): {
  client: ApiClient;
  call: ReturnType<typeof vi.fn<(route: RouteContract, options?: CallOptions) => unknown>>;
} {
  const answers: Readonly<Record<string, unknown>> = {
    [headcountRoute.operationId]: server.headcount ?? attendanceHeadcount(),
    [presenceRoute.operationId]: server.presence ?? {
      at: '2026-03-02T05:20:00.000Z',
      data: [present(), stranger],
      page: { limit: 50, nextCursor: null },
      complete: true,
    },
    [musterRoute.operationId]: server.muster ?? {
      at: '2026-03-02T05:20:00.000Z',
      accountedFor: [{ ...present(), noExitRecorded: false }],
      lowAssurance: [],
      unconfirmed: [{ ...stranger, reason: 'SEQ_GAP', noExitRecorded: false }],
      gates: [gate()],
      otherSilentGates: 0,
      complete: true,
    },
    [lateRoute.operationId]: server.late ?? {
      day: '2026-03-02',
      workingDay: true,
      lateAfter: '2026-03-02T03:15:00.000Z',
      data: [
        {
          person: { workerId: id('0f002'), fullName: 'Synthetic Person Two' },
          employerOrganisationId: TEST_ORGANISATION_ID,
          arrivedAt: '2026-03-02T04:00:00.000Z',
        },
      ],
      complete: true,
    },
    [reviewQueueRoute.operationId]: {
      data: server.queue ?? [reviewEntry()],
      page: { limit: 50, nextCursor: null },
    },
    cosignAttendanceEntry: handEntry(),
    [listDevicesRoute.operationId]: { items: server.devices ?? [device()], nextCursor: null },
    [gateLocationsRoute.operationId]: {
      data: [
        { id: id('0a001'), code: 'G1', nameEn: 'North', nameAr: null, parentId: null, level: 1 },
      ],
      page: { limit: 500, nextCursor: server.morePlaces ? 'more' : null },
    },
    enrolAttendanceDevice: {
      device: device(),
      credential: { keyId: 'pmd1.test', secret: 'synthetic-value' },
    },
    [absentRoute.operationId]: server.absent ?? {
      day: '2026-03-02',
      workingDay: true,
      absentAt: '2026-03-02T06:00:00.000Z',
      due: true,
      data: [
        {
          person: { workerId: id('0f003'), fullName: 'Synthetic Person Three' },
          employerOrganisationId: TEST_ORGANISATION_ID,
          tradeCode: 'mason',
          pendingConfirmation: true,
        },
      ],
      complete: true,
    },
  };
  let lost = server.loseFirstEnrol === true;
  const call = vi.fn((route: RouteContract) => {
    if (lost && route.operationId === 'enrolAttendanceDevice') {
      lost = false;
      return Promise.reject(refusal(503, 'unavailable', route.operationId));
    }
    if (server.refuse !== undefined) {
      return Promise.reject(refusal(server.refuse, 'forbidden', route.operationId));
    }
    const decision = server.refuseDecision;
    if (decision && route.operationId === 'cosignAttendanceEntry') {
      return Promise.reject(refusal(decision.status, decision.code, route.operationId));
    }
    return Promise.resolve({ status: 200, data: answers[route.operationId] });
  });
  return { client: { call } as unknown as ApiClient, call };
}
