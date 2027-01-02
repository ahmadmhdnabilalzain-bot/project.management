import {
  getMeetingActionRoute,
  listMeetingActionsRoute,
  type MeetingActionDetailResponse,
  type MeetingActionResponse,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';

/** Synthetic actions only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export function actionItem(changes: Partial<MeetingActionResponse> = {}): MeetingActionResponse {
  return {
    id: id('0b001'),
    ref: 'MOM-MT1-GB-PRG-0001-A01',
    meetingId: id('0a001'),
    seriesId: id('0a101'),
    textEn: 'Send the method statement',
    textAr: 'إرسال بيان طريقة العمل',
    organisationId: id('0000a'),
    organisationName: { nameEn: 'Gulf Build', nameAr: 'خليج للبناء' },
    forOrganisationName: null,
    personName: null,
    dueOn: '2027-01-10',
    checkOrganisationId: id('0000b'),
    checkOrganisationName: { nameEn: 'Harbour Consult', nameAr: null },
    checkOn: '2027-01-12',
    checker: { userId: id('00c01'), name: 'Dana Checker' },
    hasCost: false,
    status: 'open',
    overdue: false,
    flagged: false,
    rowVersion: 4,
    ...changes,
  };
}

export function actionDetail(
  changes: Partial<MeetingActionDetailResponse> = {},
): MeetingActionDetailResponse {
  return { ...actionItem(), history: [], checks: [], actions: ['check'], ...changes };
}

export interface FakeMeetingActions {
  readonly items?: readonly MeetingActionResponse[];
  readonly detail?: MeetingActionDetailResponse;
  /** Thrown by a command instead of answering. */
  readonly refuses?: Error;
}

export function fakeMeetingActions({
  items = [actionItem()],
  detail = actionDetail(),
  refuses,
}: FakeMeetingActions = {}) {
  const answer = (route: RouteContract, _options?: CallOptions) => {
    if (route.operationId === listMeetingActionsRoute.operationId) {
      return Promise.resolve({ status: 200, data: { items, nextCursor: null } });
    }
    if (route.operationId === getMeetingActionRoute.operationId) {
      return Promise.resolve({ status: 200, data: detail });
    }
    return refuses ? Promise.reject(refuses) : Promise.resolve({ status: 200, data: detail });
  };
  const call = vi.fn(answer);
  return { call, client: { call } as unknown as ApiClient };
}
