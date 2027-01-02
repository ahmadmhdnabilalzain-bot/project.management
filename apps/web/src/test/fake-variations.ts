import {
  createSignatureChallengeRoute,
  createVariationRoute,
  getVariationPriceRoute,
  getVariationRoute,
  listContractsRoute,
  listVariationsRoute,
  putVariationPriceRoute,
  type RouteContract,
  type SignatureChallengeResponse,
  type VariationDetail,
  type VariationPrice,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic variations only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export const MAIN_CONTRACT = id('0c0c1');

export function variation(changes: Partial<VariationDetail> = {}): VariationDetail {
  return {
    id: id('0a0a1'),
    contractId: MAIN_CONTRACT,
    ref: 'VO-0001',
    titleEn: 'Move the substation',
    titleAr: 'نقل المحطة الفرعية',
    origin: 'contractor_request',
    cause: 'site_condition',
    status: 'under_assessment',
    hasCost: true,
    timeEffectDaysClaimed: 14,
    affectsCompletion: false,
    disciplineCode: 'MEP',
    locationNodeId: null,
    ownerApprovalRequired: true,
    raisedByOrganisationId: id('0000a'),
    createdAt: '2026-12-10T06:00:00.000Z',
    submittedAt: '2026-12-11T06:00:00.000Z',
    rowVersion: 3,
    description: 'The substation clashes with the ramp.',
    lang: 'en',
    earlyWarning: null,
    actions: [],
    decidedAt: null,
    openStep: null,
    ...changes,
  };
}

export const PRICE: VariationPrice = {
  currency: 'AED',
  estimatedMinor: 40_000_00,
  quotedMinor: 45_000_00,
  valuationBasis: 'lump_sum',
  justification: '',
  rowVersion: 1,
};

export interface FakeVariations {
  records?: readonly VariationDetail[];
  /** The price route's answer: a price, or the status it refuses with. */
  price?: VariationPrice | 403 | 404;
  /** What the server fixes to be signed; absent, it asks for a fresh sign-in. */
  signing?: SignatureChallengeResponse;
}

export function fakeVariations(server: FakeVariations = {}) {
  const records = server.records ?? [variation()];
  // Saving a price makes it readable, as on the server.
  let price = server.price ?? PRICE;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { variationId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const one = records.find((record) => record.id === params.variationId) ?? records[0];
    switch (route.operationId) {
      case listVariationsRoute.operationId:
        return answer(200, { items: records, nextCursor: null });
      case getVariationRoute.operationId:
        return one === undefined
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, one);
      case getVariationPriceRoute.operationId:
        if (price === 403) {
          return Promise.reject(refusal(403, 'CONTRACT_VALUE_NOT_SHOWN', route.operationId));
        }
        return price === 404
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : // A read takes a moment, as over a network: the screen is drawn while it waits.
            new Promise((resolve) => setTimeout(resolve, 20, { status: 200, data: price }));
      case listContractsRoute.operationId:
        return answer(200, {
          items: [{ id: MAIN_CONTRACT, kind: 'main', reference: 'MC-001' }],
          nextCursor: null,
        });
      case createSignatureChallengeRoute.operationId:
        return server.signing === undefined
          ? Promise.reject(refusal(401, 'STEP_UP_REQUIRED', route.operationId))
          : answer(201, server.signing);
      case putVariationPriceRoute.operationId:
        price = PRICE;
        return answer(200, price);
      default:
        return answer(
          route.operationId === createVariationRoute.operationId ? 201 : 200,
          one ?? variation(),
        );
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
