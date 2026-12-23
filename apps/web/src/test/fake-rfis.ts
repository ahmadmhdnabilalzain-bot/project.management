import {
  createRfiRoute,
  getRfiRoute,
  listAttachmentsRoute,
  listRfiPartiesRoute,
  listRfisRoute,
  type AttachmentResponse,
  openRfiAnswerFilesRoute,
  type RfiDetail,
  type RfiParties,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic requests only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const PARTIES: RfiParties = {
  addressees: [{ organisationId: id('0000b'), name: 'Gulf Design' }],
  subcontractors: [{ organisationId: id('0000c'), name: 'Cool Air Works' }],
};

export function rfi(changes: Partial<RfiDetail> = {}): RfiDetail {
  return {
    id: id('0a0f1'),
    reference: 'RFI-MT1-0001',
    state: 'open',
    subject: 'Ceiling height at the lift lobby',
    question: 'The duct runs below the ceiling level. Which one governs?',
    lang: 'en',
    disciplineCode: 'ARC',
    locationNodeId: null,
    ownerOrganisationId: id('0000a'),
    addressedOrganisationId: id('0000b'),
    subcontractorOrganisationId: null,
    ownerOrganisationName: 'Gulf Build',
    addressedOrganisationName: 'Gulf Design',
    subcontractorOrganisationName: null,
    place: 'L7 corridor',
    drawingRef: 'ARC-RCP-210 D',
    specSection: null,
    answerDays: 7,
    dueDate: '2099-01-08',
    overdue: false,
    toBeSentAgain: false,
    pausedDays: 0,
    criticalPath: false,
    blockedDescription: null,
    blockedFrom: null,
    costImpact: null,
    timeImpact: null,
    sentAt: '2026-12-10T06:00:00.000Z',
    answeredAt: null,
    closedAt: null,
    voidReason: null,
    rowVersion: 2,
    actions: [],
    answerFilesRecordId: null,
    entries: [],
    createdAt: '2026-12-10T06:00:00.000Z',
    updatedAt: '2026-12-10T06:00:00.000Z',
    ...changes,
  };
}

export const ANSWER_FILES = '0190c7a1-0000-7000-8000-00000000f11e';

export interface FakeRfis {
  records?: readonly RfiDetail[];
  /** The files of whichever record is asked about. */
  files?: readonly AttachmentResponse[];
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
}

export function fakeRfis(server: FakeRfis = {}) {
  const records = server.records ?? [rfi()];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { rfiId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const one = records.find((record) => record.id === params.rfiId) ?? records[0];
    switch (route.operationId) {
      case listRfisRoute.operationId: {
        const waiting = (options.query as Record<string, unknown> | undefined)?.[
          'filter[waitingOn]'
        ];
        const data =
          waiting === 'me' ? records.filter((record) => record.actions.length > 0) : records;
        return answer(200, { data, page: { limit: 50, nextCursor: null } });
      }
      case getRfiRoute.operationId:
        return one === undefined
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, one);
      case listRfiPartiesRoute.operationId:
        return answer(200, PARTIES);
      case openRfiAnswerFilesRoute.operationId:
        return answer(200, { id: ANSWER_FILES });
      case listAttachmentsRoute.operationId:
        return answer(200, { items: server.files ?? [], nextCursor: null });
      default:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return answer(route.operationId === createRfiRoute.operationId ? 201 : 200, one ?? rfi());
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
