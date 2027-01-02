import {
  createSignatureChallengeRoute,
  getDeviationCostRoute,
  getDeviationRoute,
  listContractsRoute,
  listDeviationsRoute,
  putDeviationCostRoute,
  type DeviationCost,
  type DeviationDetail,
  type RouteContract,
  type SignatureChallengeResponse,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic deviations only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

const MAIN_CONTRACT = id('0c0c1');

export function deviation(changes: Partial<DeviationDetail> = {}): DeviationDetail {
  return {
    id: id('0d0d1'),
    contractId: MAIN_CONTRACT,
    ref: 'DEV-0001',
    sourceKind: 'substitution_request',
    titleEn: 'Another door maker',
    titleAr: 'مورد أبواب آخر',
    category: 'material_substitution',
    severity: 'major',
    status: 'raised',
    hasCost: true,
    affectsAuthorityApproval: false,
    ownerApprovalRequired: null,
    specSectionRef: '08 14 00',
    disciplineCode: 'ARC',
    locationNodeId: null,
    raisedByOrganisationId: id('0000a'),
    createdAt: '2026-12-10T06:00:00.000Z',
    rowVersion: 2,
    description: 'The named maker cannot deliver in time.',
    lang: 'en',
    actions: [],
    openStep: null,
    ...changes,
  };
}

export const COST: DeviationCost = {
  currency: 'AED',
  costImpactMinor: -45_000_00,
  contractorShareMinor: null,
  notes: '',
  rowVersion: 1,
};

export interface FakeDeviations {
  /** What the server fixes to be signed. */
  signing?: SignatureChallengeResponse;
  records?: readonly DeviationDetail[];
  /** The cost route's answer: a cost, or the status it refuses with. */
  cost?: DeviationCost | 403 | 404;
}

export function fakeDeviations(server: FakeDeviations = {}) {
  const records = server.records ?? [deviation()];
  // Saving a cost makes it readable, as on the server.
  let cost = server.cost ?? COST;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { deviationId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const refuse = (status: number, code: string) =>
      Promise.reject(refusal(status, code, route.operationId));
    const one = records.find((record) => record.id === params.deviationId) ?? records[0];
    switch (route.operationId) {
      case listDeviationsRoute.operationId:
        return answer(200, { items: records, nextCursor: null });
      case getDeviationRoute.operationId:
        return one === undefined ? refuse(404, 'NOT_FOUND') : answer(200, one);
      case getDeviationCostRoute.operationId:
        if (cost === 403) return refuse(403, 'CONTRACT_VALUE_NOT_SHOWN');
        return cost === 404
          ? refuse(404, 'NOT_FOUND')
          : // A read takes a moment, as over a network: the screen is drawn while it waits.
            new Promise((resolve) => setTimeout(resolve, 20, { status: 200, data: cost }));
      case listContractsRoute.operationId:
        return answer(200, {
          items: [{ id: MAIN_CONTRACT, kind: 'main', reference: 'MC-001' }],
          nextCursor: null,
        });
      case putDeviationCostRoute.operationId:
        cost = COST;
        return answer(200, cost);
      case createSignatureChallengeRoute.operationId:
        return answer(201, server.signing);
      default:
        return answer(200, one ?? deviation());
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
