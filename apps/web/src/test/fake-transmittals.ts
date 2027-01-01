import {
  createDistributionListRoute,
  type DistributionList,
  downloadAttachmentRoute,
  getTransmittalChoicesRoute,
  getTransmittalRoute,
  listDistributionListsRoute,
  listTransmittalsRoute,
  retireDistributionListRoute,
  type RouteContract,
  type TransmittalChoices,
  type TransmittalDetail,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic transmittals only. */
const id = (tail: string) => `0190c7a2-0000-7000-8000-0000000${tail}`;

export function transmittal(changes: Partial<TransmittalDetail> = {}): TransmittalDetail {
  return {
    id: id('0a0f1'),
    ref: 'TRN-MT1-0001',
    purpose: 'for_approval',
    state: 'issued',
    origin: 'manual',
    trigger: null,
    from: { organisationId: id('0000a'), name: 'Gulf Build', nameAr: null },
    issuedAt: '2026-12-10T06:00:00.000Z',
    responseRequiredBy: null,
    correctsTransmittalId: null,
    submittal: null,
    recipients: [
      {
        organisationId: id('0000b'),
        name: 'Gulf Design',
        nameAr: null,
        kind: 'to',
        deliveredAt: '2026-12-10T06:00:00.000Z',
        firstViewedAt: null,
        acknowledgedAt: null,
      },
    ],
    items: [{ attachmentId: id('0f001'), fileName: 'slab.pdf', revisionRef: '2', fileSha256: 'a' }],
    canAcknowledge: false,
    sheetAttachmentId: null,
    ...changes,
  };
}

export const CHOICES: TransmittalChoices = {
  addressees: [
    { participantId: id('0b00b'), organisationId: id('0000b'), name: 'Gulf Design', nameAr: null },
    { participantId: id('0b00c'), organisationId: id('0000c'), name: 'Cool Air', nameAr: null },
  ],
  files: [
    {
      attachmentId: id('0f001'),
      kind: 'submittal',
      number: 'SUB-MT1-0004',
      titleEn: 'Slab reinforcement',
      titleAr: null,
      revision: '2',
      fileName: 'slab.pdf',
    },
  ],
};

export const LIST: DistributionList = {
  id: id('0d001'),
  name: 'Structure issue',
  docTypes: [],
  disciplines: [],
  purposeDefault: 'for_construction',
  rowVersion: 3,
  members: [
    {
      participantId: id('0b00b'),
      kind: 'to',
      organisationId: id('0000b'),
      name: 'Gulf Design',
      nameAr: null,
    },
  ],
};

export interface FakeTransmittals {
  records?: readonly TransmittalDetail[];
  lists?: readonly DistributionList[];
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
}

export function fakeTransmittals(server: FakeTransmittals = {}) {
  const records = server.records ?? [transmittal()];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}) => {
    const params = (options.params ?? {}) as { transmittalId?: string };
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    const one = records.find((record) => record.id === params.transmittalId) ?? records[0];
    switch (route.operationId) {
      case listTransmittalsRoute.operationId:
        return answer(200, { data: records, page: { limit: 50, nextCursor: null } });
      case getTransmittalRoute.operationId:
        return one === undefined
          ? Promise.reject(refusal(404, 'NOT_FOUND', route.operationId))
          : answer(200, one);
      case getTransmittalChoicesRoute.operationId:
        return answer(200, CHOICES);
      case listDistributionListsRoute.operationId:
        return answer(200, { data: server.lists ?? [LIST] });
      case downloadAttachmentRoute.operationId:
        return answer(200, {
          filename: 'slab.pdf',
          download: { url: 'https://files.test/slab', headers: {}, expiresAt: '2099-01-01' },
        });
      default:
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        if (route.operationId === retireDistributionListRoute.operationId) {
          return answer(204, undefined);
        }
        if (route.operationId === createDistributionListRoute.operationId) {
          return answer(201, LIST);
        }
        return answer(route.operationId.startsWith('send') ? 201 : 200, one ?? transmittal());
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
