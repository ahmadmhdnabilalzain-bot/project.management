import {
  createDecisionRoute,
  getDecisionRoute,
  listAttachmentsRoute,
  listDecisionPartiesRoute,
  listDecisionsRoute,
  listDecisionUpdatesRoute,
  type AttachmentResponse,
  type DecisionDetail,
  type DecisionParties,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic decisions only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const DECISION_PARTIES: DecisionParties = {
  addressees: [{ organisationId: id('0000d'), name: 'Palm Developments' }],
  affected: [{ organisationId: id('0000a'), name: 'Gulf Build' }],
};

export const OPTIONS: DecisionDetail['options'] = [
  {
    id: id('00f01'),
    optionNo: 1,
    labelEn: 'Beige marble',
    labelAr: 'رخام بيج',
    description: null,
    lang: 'en',
    recommended: true,
  },
  {
    id: id('00f02'),
    optionNo: 2,
    labelEn: 'Grey granite',
    labelAr: null,
    description: null,
    lang: 'en',
    recommended: false,
  },
];

export function decision(changes: Partial<DecisionDetail> = {}): DecisionDetail {
  return {
    id: id('0d001'),
    reference: 'DEC-MT1-0001',
    status: 'open',
    titleEn: 'Lobby floor finish',
    titleAr: 'تشطيب أرضية المدخل',
    category: 'finish_selection',
    responseKind: 'choice',
    description: 'Choose the stone of the lobby floor.',
    lang: 'en',
    sourceKind: 'manual',
    sourceRefId: null,
    raisedByOrganisationId: id('0000a'),
    raisedByOrganisationName: 'Gulf Build',
    affectedOrganisationId: id('0000a'),
    affectedOrganisationName: 'Gulf Build',
    addressedOrganisationId: id('0000d'),
    addressedOrganisationName: 'Palm Developments',
    wbsNodeId: null,
    locationNodeId: null,
    disciplineCode: null,
    leadTimeWorkingDays: null,
    dueDate: '2099-03-02',
    dueBasis: 'manual',
    activityPlannedStart: null,
    dueReasonCode: 'agreed_in_meeting',
    effectAreas: ['programme'],
    criticalToHandover: false,
    slipDaysPerDayLate: 0,
    hasCostIfLate: false,
    lateEffectText: 'The floor starts late.',
    lateEffectLang: 'en',
    daysLate: 0,
    declaredSlipDays: 0,
    effectBasis: 'declared',
    overdue: false,
    selectedOptionId: null,
    decisionNote: null,
    decisionNoteLang: null,
    decidedAt: null,
    questionOpenSince: null,
    supersedesDecisionId: null,
    supersededByDecisionId: null,
    rowVersion: 3,
    actions: [],
    createdAt: '2026-12-10T06:00:00.000Z',
    updatedAt: '2026-12-10T06:00:00.000Z',
    options: OPTIONS,
    links: [],
    files: [],
    ...changes,
  };
}

export interface FakeDecisions {
  records?: readonly DecisionDetail[];
  files?: readonly AttachmentResponse[];
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
  /** Makes reading one decision fail. */
  refuseReading?: Error;
}

export function fakeDecisions(server: FakeDecisions = {}) {
  // Read at each call, so that a test can change what the server holds.
  const recordsNow = () => server.records ?? [decision()];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { decisionId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const records = recordsNow();
    const one = records.find((record) => record.id === params.decisionId) ?? records[0];
    switch (route.operationId) {
      case listDecisionsRoute.operationId: {
        const mine = (options.query as Record<string, unknown> | undefined)?.['mine'];
        const data =
          mine === 'true' ? records.filter((r) => r.actions.includes('answer')) : records;
        return answer(200, { data, page: { limit: 50, nextCursor: null } });
      }
      case getDecisionRoute.operationId:
        if (server.refuseReading) return Promise.reject(server.refuseReading);
        return one === undefined
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, one);
      case listDecisionUpdatesRoute.operationId:
        return answer(200, { data: [] });
      case listDecisionPartiesRoute.operationId:
        return answer(200, DECISION_PARTIES);
      case listAttachmentsRoute.operationId:
        return answer(200, { items: server.files ?? [], nextCursor: null });
      default:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        return answer(
          route.operationId === createDecisionRoute.operationId ? 201 : 200,
          one ?? decision(),
        );
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
