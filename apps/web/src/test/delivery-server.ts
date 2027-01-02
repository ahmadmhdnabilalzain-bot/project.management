import {
  type Delivery,
  type DeliveryChoices,
  deliverySummarySchema,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient } from '../api/client';

export const DELIVERY_ID = '018f3c10-0000-7000-8000-0000000000d1';
const ORG = '018f3c10-0000-7000-8000-0000000000a1';
export const PACKAGE_ID = '018f3c10-0000-7000-8000-0000000000b1';
export const SUBMITTAL_ID = '018f3c10-0000-7000-8000-0000000000c1';
export const LINE_ID = '018f3c10-0000-7000-8000-0000000000e1';

export const DELIVERY_CHOICES: DeliveryChoices = {
  mayCreate: true,
  workPackages: [{ id: PACKAGE_ID, code: 'W1', nameEn: 'Frame', nameAr: null, parents: [] }],
  holders: [],
  materialSubmittals: [{ id: SUBMITTAL_ID, ref: 'SUB-0001', titleEn: 'Rebar', titleAr: null }],
};

export function delivery(extra: Partial<Delivery> = {}): Delivery {
  return {
    id: DELIVERY_ID,
    ref: 'DEL-TWR-0001',
    supplierName: 'Gulf Steel',
    holderOrgId: ORG,
    holderName: 'Main Contracting',
    expectedOn: '2026-12-01',
    receivedOn: null,
    status: 'expected',
    late: true,
    lineCount: 1,
    unlinkedCount: 1,
    wbsNodeId: PACKAGE_ID,
    deliveryNoteNo: null,
    poRef: 'PO-7',
    cancelReason: null,
    lines: [
      {
        id: LINE_ID,
        lineNo: 1,
        description: 'Rebar 16 mm',
        uom: 'kg',
        expectedQty: 1000,
        receivedQty: null,
        overDelivered: false,
        batchNo: null,
        state: 'expected',
        material: null,
      },
    ],
    rowVersion: 3,
    canEdit: true,
    ...extra,
  };
}

/** A fake API of the delivery screens: one record, the choices and no file. */
export function deliveryServer(record: Delivery, choices = DELIVERY_CHOICES) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listDeliveries: { items: [deliverySummarySchema.parse(record)], nextCursor: null },
      getDeliveryChoices: choices,
      listAttachments: { items: [], nextCursor: null },
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}
