/** The routes of the required submittals, for screen tests. */
import {
  acceptRequiredSubmittalRoute,
  type BookReadingResponse,
  listRequiredSubmittalsRoute,
  readSpecificationBookRoute,
  type RequiredSubmittal,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';

export const BOOK_ID = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';

export const requiredRow = (over: Partial<RequiredSubmittal> = {}): RequiredSubmittal => ({
  id: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d',
  sectionNo: '09 30 13',
  specSectionId: null,
  clause: '1.2 A',
  kind: 'mas',
  titleEn: 'Tile data sheets',
  titleAr: 'نشرات البلاط',
  disciplineCode: 'ARC',
  source: 'submittal',
  sourceId: BOOK_ID,
  pageNo: 4,
  state: 'accepted',
  acceptedAt: '2026-05-04T08:00:00+04:00',
  ...over,
});

export const READING: BookReadingResponse = {
  read: true,
  truncated: false,
  lines: [
    {
      key: 'a'.repeat(64),
      sectionNo: '09 30 13',
      clause: '1.2 A',
      kind: 'mas',
      title: 'Product Data',
      excerpt: 'Product Data: For each type.',
      pageNo: 4,
      accepted: true,
    },
    {
      key: 'b'.repeat(64),
      sectionNo: '09 30 13',
      clause: '1.2 B',
      kind: null,
      title: 'Warranty terms',
      excerpt: 'Warranty terms.',
      pageNo: 4,
      accepted: false,
    },
  ],
};

export interface FakeRequired {
  readonly rows?: readonly RequiredSubmittal[];
  readonly reading?: BookReadingResponse;
}

export function fakeRequired({ rows = [requiredRow()], reading = READING }: FakeRequired = {}) {
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}) => {
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    switch (route.operationId) {
      case listRequiredSubmittalsRoute.operationId:
        return answer(200, { data: rows });
      case readSpecificationBookRoute.operationId:
        return answer(200, reading);
      case acceptRequiredSubmittalRoute.operationId:
        return answer(201, requiredRow());
      default:
        return answer(200, requiredRow({ state: 'withdrawn' }));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
