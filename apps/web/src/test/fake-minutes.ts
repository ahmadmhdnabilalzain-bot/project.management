import type {
  ExportJob,
  IssuedMinutesResponse,
  MeetingActionDetailResponse,
  MeetingActionResponse,
  MeetingMinutesResponse,
  RouteContract,
} from '@pm/contracts';
import type { AttachmentResponse } from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal, TEST_ORGANISATION_ID } from './fake-api';

/** Synthetic minutes and actions only: the Tuesday example of the weekly meeting. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
export const CONSULTANT = { nameEn: 'Harbour Consult', nameAr: 'هاربر للاستشارات' };
export const CONTRACTOR = { nameEn: 'Gulf Build', nameAr: 'خليج للبناء' };
export const CONTRACTOR_ID = id('0000c');
export const PERSON_ID = id('00c03');
export const MEETING_ID = id('0a001');

export function action(changes: Partial<MeetingActionResponse> = {}): MeetingActionResponse {
  return {
    id: id('0b001'),
    ref: 'ACT-MT1-HC-PRG-0001',
    meetingId: MEETING_ID,
    textEn: 'Survey the facade embeds',
    textAr: null,
    organisationId: CONTRACTOR_ID,
    organisationName: CONTRACTOR,
    forOrganisationName: null,
    personName: 'Dina Karlsson',
    dueOn: '2027-01-12',
    checkOrganisationId: TEST_ORGANISATION_ID,
    checkOrganisationName: CONSULTANT,
    checkOn: '2027-01-12',
    hasCost: false,
    status: 'open',
    seriesId: id('0e001'),
    overdue: false,
    flagged: false,
    rowVersion: 1,
    ...changes,
  };
}

export function actionDetail(
  changes: Partial<MeetingActionDetailResponse> = {},
): MeetingActionDetailResponse {
  return { ...action(), minutesId: id('0c001'), history: [], actions: [], ...changes };
}

export function issuedMinutes(changes: Partial<IssuedMinutesResponse> = {}): IssuedMinutesResponse {
  return {
    id: id('0c001'),
    meetingId: MEETING_ID,
    meetingRef: 'MOM-MT1-HC-PRG-0001',
    heldOn: '2027-01-05',
    titleEn: 'Weekly progress meeting',
    titleAr: 'اجتماع المتابعة الأسبوعي',
    versionNo: 1,
    status: 'issued_for_comment',
    issuedAt: '2027-01-05T10:00:00.000Z',
    approval: null,
    openStep: null,
    attendees: [
      {
        organisationId: CONTRACTOR_ID,
        organisationName: CONTRACTOR,
        personName: 'Dina Karlsson',
        attendance: 'present',
      },
    ],
    withoutCopy: [],
    items: [
      {
        itemKey: id('0d001'),
        seq: 1,
        kind: 'action',
        textEn: 'Survey the facade embeds',
        textAr: null,
        decidedByPartyClass: null,
        contractualFlag: false,
        visibility: 'attendees_and_tagged',
        hasCost: false,
        action: action(),
      },
    ],
    ...changes,
  };
}

export type Draft = NonNullable<MeetingMinutesResponse['draft']>;

export function minutesDraft(changes: Partial<Draft> = {}): Draft {
  return {
    rowVersion: 2,
    items: [],
    companies: [
      { organisationId: CONTRACTOR_ID, name: CONTRACTOR, hasLogin: true },
      { organisationId: TEST_ORGANISATION_ID, name: CONSULTANT, hasLogin: true },
      {
        organisationId: id('0000d'),
        name: { nameEn: 'Painting works', nameAr: null },
        hasLogin: false,
      },
    ],
    people: [{ userId: PERSON_ID, organisationId: CONTRACTOR_ID, name: 'Dina Karlsson' }],
    ...changes,
  };
}

export function minutesPageData(
  changes: Partial<MeetingMinutesResponse> = {},
): MeetingMinutesResponse {
  return {
    meetingId: MEETING_ID,
    draft: minutesDraft(),
    issued: null,
    carriedActions: [],
    actions: ['editDraft', 'issue'],
    ...changes,
  };
}

export interface FakeMinutes {
  readonly page?: MeetingMinutesResponse;
  readonly latest?: IssuedMinutesResponse | Error | null;
  readonly files?: readonly AttachmentResponse[];
  readonly byId?: IssuedMinutesResponse | Error;
  readonly detail?: MeetingActionDetailResponse;
  readonly list?: readonly MeetingActionResponse[];
  /** Answers commands, in the order they arrive. An error is thrown; a promise is waited for. */
  readonly commands?: readonly (Error | 'ok' | Promise<unknown>)[];
  /** How the file job of the minutes ends. */
  readonly fileJob?: 'succeeded' | 'failed';
}

function exportJob(status: ExportJob['status']): ExportJob {
  return {
    id: id('0e001'),
    dataset: 'meeting-minutes',
    format: 'pdf',
    locale: 'en',
    status,
    failureCode: status === 'failed' ? 'EXPORT_ACCESS_LOST' : null,
    rowCount: status === 'succeeded' ? 1 : null,
    createdAt: '2027-01-05T10:00:00.000Z',
    expiresAt: status === 'succeeded' ? '2027-01-12T10:00:00.000Z' : null,
  };
}

export function fakeMinutes({
  page = minutesPageData(),
  latest = null,
  byId = issuedMinutes(),
  detail = actionDetail(),
  list = [action()],
  commands = [],
  files = [],
  fileJob = 'succeeded',
}: FakeMinutes) {
  const answers = [...commands];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    const command = (data: unknown) => {
      const answer = answers.shift() ?? 'ok';
      if (answer instanceof Promise) return answer.then(() => ok(data));
      return answer === 'ok' ? ok(data) : Promise.reject(answer);
    };
    switch (route.operationId) {
      case 'getMeetingMinutes':
        return ok(page);
      case 'getLatestMinutes':
        return latest instanceof Error ? Promise.reject(latest) : ok({ latest });
      case 'getMinutes':
        return byId instanceof Error ? Promise.reject(byId) : ok(byId);
      case 'listMeetingActions':
        return ok({ items: list, nextCursor: null });
      case 'getMeetingAction':
        return ok(detail);
      case 'listAttachments':
        return ok({ items: files, nextCursor: null });
      case 'listMeetings':
        return ok({ items: [], nextCursor: null, canCreate: false });
      case 'createExport':
        return Promise.resolve({ status: 202, data: exportJob('queued') });
      case 'getExport':
        return ok(exportJob(fileJob));
      case 'downloadExport':
        return ok({ url: 'https://files.test/minutes.pdf', expiresAt: '2027-01-12T10:00:00.000Z' });
      case 'putMinutesDraft': {
        const { items } = options.body as { items: Draft['items'] };
        return command({ ...page, draft: { ...minutesDraft(), items, rowVersion: 3 } });
      }
      case 'startMinutes':
      case 'issueMinutes':
      case 'giveMinutesCopy':
      case 'decideWorkflowStep':
      case 'reportActionDone':
      case 'acceptAction':
      case 'sendActionBack':
      case 'flagAction':
        return command(detail);
      default:
        return Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
