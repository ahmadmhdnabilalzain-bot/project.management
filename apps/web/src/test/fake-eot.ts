import {
  determineEotClaimRoute,
  getEotClaimRoute,
  listContractsRoute,
  listEotClaimsRoute,
  type EotClaimDetail,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic claims only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

const MAIN_CONTRACT = id('0c0c1');

export function claim(changes: Partial<EotClaimDetail> = {}): EotClaimDetail {
  return {
    id: id('0e0e1'),
    contractId: MAIN_CONTRACT,
    ref: 'EOT-0001',
    titleEn: 'Late access to the basement',
    titleAr: 'تأخر تسليم القبو',
    status: 'draft',
    causeParty: 'owner',
    neutralCause: null,
    daysClaimed: 21,
    hasCost: true,
    raisedByOrganisationId: id('0000a'),
    createdAt: '2026-12-10T06:00:00.000Z',
    submittedAt: null,
    rowVersion: 3,
    noticeServedOn: null,
    noticeServedTo: null,
    noticeClauseRef: null,
    entitlementClauseRef: '8.5',
    climaticDataRef: null,
    ownerAcceptanceRequired: null,
    daysDetermined: null,
    daysAccepted: null,
    decidedAt: null,
    openStep: null,
    variationLinks: [],
    actions: [],
    ...changes,
  };
}

export function fakeEot(records: readonly EotClaimDetail[] = [claim()]) {
  let shown = records;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { eotClaimId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const one = shown.find((record) => record.id === params.eotClaimId) ?? shown[0];
    switch (route.operationId) {
      case listEotClaimsRoute.operationId:
        return answer(200, { items: shown, nextCursor: null });
      case getEotClaimRoute.operationId:
        return one === undefined
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, one);
      case listContractsRoute.operationId:
        return answer(200, {
          items: [{ id: MAIN_CONTRACT, kind: 'main', reference: 'MC-001' }],
          nextCursor: null,
        });
      case determineEotClaimRoute.operationId: {
        // The recorded figure is read back, as on the server.
        const { daysDetermined } = options.body as { daysDetermined: number };
        shown = shown.map((record) => ({ ...record, daysDetermined }));
        return answer(200, shown[0]);
      }
      default:
        return answer(200, one ?? claim());
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
