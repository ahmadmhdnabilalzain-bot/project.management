import {
  type AttachmentResponse,
  type CorrespondenceDetail,
  type CorrespondenceParties,
  createCorrespondenceRoute,
  getCorrespondenceRoute,
  listAttachmentsRoute,
  listCorrespondencePartiesRoute,
  listCorrespondenceRoute,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic records only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const CONTRACTOR = { organisationId: id('0000a'), name: 'Gulf Build' };
export const CONSULTANT = { organisationId: id('0000b'), name: 'Gulf Design' };

export const PARTIES: CorrespondenceParties = {
  companies: [
    { ...CONTRACTOR, mayBeInstructed: true },
    { organisationId: id('0000d'), name: 'Marina Estates', mayBeInstructed: false },
  ],
  kinds: ['engineer_instruction', 'architect_instruction', 'letter', 'memo'],
};

export function correspondence(changes: Partial<CorrespondenceDetail> = {}): CorrespondenceDetail {
  return {
    id: id('0c0f1'),
    kind: 'engineer_instruction',
    reference: 'EI-MT1-0001',
    state: 'sent',
    subject: 'Raise the lift lobby ceiling',
    body: 'Raise the ceiling to 2.70 m and coordinate the duct below it.',
    lang: 'en',
    disciplineCode: 'ARC',
    locationNodeId: null,
    fromOrganisationId: CONSULTANT.organisationId,
    fromOrganisationName: CONSULTANT.name,
    toOrganisationId: CONTRACTOR.organisationId,
    toOrganisationName: CONTRACTOR.name,
    copyTo: [],
    repliesToId: null,
    yourReference: null,
    replyBy: '2099-01-12',
    contractualNotice: false,
    noticeClause: null,
    sentAt: '2026-12-10T06:00:00.000Z',
    acknowledgeBy: '2099-01-08',
    firstViewedAt: null,
    acknowledgedAt: null,
    acknowledgedByName: null,
    acknowledgementLate: false,
    replyLate: false,
    costEffect: null,
    timeEffect: null,
    closedAt: null,
    voidReason: null,
    rowVersion: 2,
    actions: [],
    createdAt: '2026-12-10T06:00:00.000Z',
    updatedAt: '2026-12-10T06:00:00.000Z',
    repliesTo: null,
    replies: [],
    ...changes,
  };
}

export interface FakeCorrespondence {
  records?: readonly CorrespondenceDetail[];
  /** The files of whichever record is asked about. */
  files?: readonly AttachmentResponse[];
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
}

export function fakeCorrespondence(server: FakeCorrespondence = {}) {
  const records = server.records ?? [correspondence()];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { correspondenceId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const one = records.find((record) => record.id === params.correspondenceId) ?? records[0];
    switch (route.operationId) {
      case listCorrespondenceRoute.operationId: {
        const query = options.query as Record<string, unknown> | undefined;
        const data =
          query?.['filter[waitingOn]'] === 'me'
            ? records.filter((record) => record.actions.length > 0)
            : records;
        return answer(200, { data, page: { limit: 50, nextCursor: null } });
      }
      case getCorrespondenceRoute.operationId:
        return one === undefined
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, one);
      case listCorrespondencePartiesRoute.operationId:
        return answer(200, PARTIES);
      case listAttachmentsRoute.operationId:
        return answer(200, { items: server.files ?? [], nextCursor: null });
      default:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return answer(
          route.operationId === createCorrespondenceRoute.operationId ? 201 : 200,
          one ?? correspondence(),
        );
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
