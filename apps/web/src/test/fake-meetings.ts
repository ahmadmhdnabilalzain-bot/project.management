import {
  getMeetingMinutesRoute,
  getMeetingRoute,
  listMeetingsRoute,
  meetingChoicesRoute,
  type MeetingChoicesResponse,
  type MeetingListItem,
  type MeetingListResponse,
  type MeetingMinutesResponse,
  type MeetingPageResponse,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal, TEST_ORGANISATION_ID } from './fake-api';

/** Synthetic meetings only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
const CHAIR = { nameEn: 'Gulf Build', nameAr: 'خليج للبناء' };
const CONSULTANT = { nameEn: 'Harbour Consult', nameAr: null };

export function meetingPage(changes: Partial<MeetingPageResponse> = {}): MeetingPageResponse {
  return {
    id: id('0a001'),
    seriesId: id('0a101'),
    ref: 'MOM-MT1-GB-PRG-0001',
    sequenceNo: 1,
    date: '2027-01-12',
    scheduledAt: '2027-01-12T06:00:00.000Z',
    status: 'scheduled',
    needsMove: false,
    cancelReason: null,
    venueText: 'Site office',
    onlineLink: null,
    chairOrganisationId: TEST_ORGANISATION_ID,
    rowVersion: 3,
    titleEn: 'Weekly progress meeting',
    titleAr: 'اجتماع المتابعة الأسبوعي',
    seriesStatus: 'active',
    seriesRowVersion: 7,
    chairName: CHAIR,
    nonWorkingDay: false,
    agenda: [],
    actions: [],
    attendees: [
      {
        id: id('0a201'),
        organisationId: id('0000b'),
        userId: id('00c01'),
        roleLabel: null,
        attendance: null,
        organisationName: CONSULTANT,
        personName: null,
        isCaller: false,
      },
    ],
    ...changes,
  };
}

export function meetingItem(changes: Partial<MeetingListItem> = {}): MeetingListItem {
  const page = meetingPage();
  return {
    id: page.id,
    seriesId: page.seriesId,
    ref: page.ref,
    sequenceNo: page.sequenceNo,
    date: page.date,
    scheduledAt: page.scheduledAt,
    status: page.status,
    needsMove: page.needsMove,
    cancelReason: page.cancelReason,
    venueText: page.venueText,
    onlineLink: page.onlineLink,
    chairOrganisationId: page.chairOrganisationId,
    rowVersion: page.rowVersion,
    titleEn: page.titleEn,
    titleAr: page.titleAr,
    chairName: CHAIR,
    nonWorkingDay: false,
    ...changes,
  };
}

export const CHOICES: MeetingChoicesResponse = {
  today: '2026-12-23',
  companies: [
    { organisationId: TEST_ORGANISATION_ID, ...CHAIR, isOwn: true },
    { organisationId: id('0000b'), ...CONSULTANT, isOwn: false },
  ],
  people: [{ userId: id('00c02'), name: 'Mariam Haddad' }],
};

export interface FakeMeetings {
  readonly list?: Partial<MeetingListResponse> | Error;
  /** A function is asked at every read, so a test can change the meeting on the server. */
  readonly page?: MeetingPageResponse | Error | (() => MeetingPageResponse);
  /** Answers commands, in the order they arrive. An error is thrown. */
  readonly commands?: readonly (Error | 'ok')[];
  readonly minutes?: MeetingMinutesResponse | Error;
}

/** The minutes of a meeting nobody has begun to write, as a person who may not write them sees. */
const NO_MINUTES: MeetingMinutesResponse = {
  meetingId: id('0a001'),
  draft: null,
  issued: null,
  carriedActions: [],
  actions: [],
};

export function fakeMeetings({
  list = {},
  page = meetingPage(),
  commands = [],
  minutes = NO_MINUTES,
}: FakeMeetings) {
  const answers = [...commands];
  const read = () => (typeof page === 'function' ? page() : page);
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    switch (route.operationId) {
      case listMeetingsRoute.operationId:
        return list instanceof Error
          ? Promise.reject(list)
          : ok({ items: [meetingItem()], nextCursor: null, canCreate: true, ...list });
      case getMeetingRoute.operationId:
        return page instanceof Error ? Promise.reject(page) : ok(read());
      case getMeetingMinutesRoute.operationId:
        return minutes instanceof Error ? Promise.reject(minutes) : ok(minutes);
      case 'assignActionNow':
        return ok(minutes);
      case meetingChoicesRoute.operationId:
        return ok(CHOICES);
      case 'createMeetingSeries':
      case 'endMeetingSeries':
      case 'cancelMeeting':
      case 'rescheduleMeeting':
      case 'addAgendaItem':
      case 'recordAttendance':
      case 'issueAgenda': {
        const answer = answers.shift() ?? 'ok';
        return answer === 'ok' ? ok(page instanceof Error ? {} : read()) : Promise.reject(answer);
      }
      default:
        return Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
