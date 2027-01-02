import {
  type AttachmentResponse,
  type Delivery,
  type DeliveryChoices,
  deliverySummarySchema,
  type RouteContract,
  type StockBalance,
  type StockMovement,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { TEST_PROJECT } from './fake-api';

export const DELIVERY_ID = '018f3c10-0000-7000-8000-0000000000d1';
const ORG = '018f3c10-0000-7000-8000-0000000000a1';
export const PACKAGE_ID = '018f3c10-0000-7000-8000-0000000000b1';
export const SUBMITTAL_ID = '018f3c10-0000-7000-8000-0000000000c1';
export const LINE_ID = '018f3c10-0000-7000-8000-0000000000e1';

export const DELIVERY_CHOICES: DeliveryChoices = {
  mayCreate: true,
  register: {
    holders: [
      { orgId: '00000000-0000-4000-8000-0000000000a1', nameEn: 'Gulf MEP', nameAr: null },
      { orgId: '00000000-0000-4000-8000-0000000000a2', nameEn: 'Marina Steel', nameAr: null },
    ],
    workPackages: [],
  },
  workPackages: [{ id: PACKAGE_ID, code: 'W1', nameEn: 'Frame', nameAr: null, parents: [] }],
  holders: [],
  materialSubmittals: [{ id: SUBMITTAL_ID, ref: 'SUB-0001', titleEn: 'Rebar', titleAr: null }],
};

export const BALANCE_ID = '018f3c10-0000-7000-8000-0000000000f1';
export const INSPECTION_ID = '018f3c10-0000-7000-8000-0000000000f2';

export const balance = (extra: Partial<StockBalance> = {}): StockBalance => ({
  id: BALANCE_ID,
  holderOrgId: ORG,
  holderName: 'Main Contracting',
  material: { ref: 'SUB-0001', titleEn: 'Rebar', titleAr: null },
  uom: 'kg',
  onHand: 100,
  awaitingInspection: 20,
  quarantined: 0,
  canIssue: true,
  canAdjust: true,
  ...extra,
});

export const MOVEMENT: StockMovement = {
  id: '018f3c10-0000-7000-8000-0000000000f3',
  type: 'issue',
  quantity: -30,
  occurredOn: '2026-12-02',
  wbsNodeId: PACKAGE_ID,
  adjustmentKind: null,
  reason: 'Level 3 slab',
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
        inspection: null,
      },
    ],
    rowVersion: 3,
    canEdit: true,
    canInspect: false,
    ...extra,
  };
}

export function file(name: string, status: AttachmentResponse['status']): AttachmentResponse {
  return {
    id: crypto.randomUUID(),
    projectId: TEST_PROJECT.projectId,
    recordType: 'delivery',
    recordId: DELIVERY_ID,
    filename: name,
    contentType: 'image/jpeg',
    sizeBytes: 100,
    status,
    refusalReason: null,
    createdAt: '2026-11-30T08:00:00.000Z',
  };
}

/** A fake API of the delivery screens: one record, the choices and its files. */
export function deliveryServer(
  record: Delivery,
  choices = DELIVERY_CHOICES,
  more: Readonly<Record<string, unknown>> = {},
) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listDeliveries: { items: [deliverySummarySchema.parse(record)], nextCursor: null },
      getDeliveryChoices: choices,
      listAttachments: { items: [], nextCursor: null },
      ...more,
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}
