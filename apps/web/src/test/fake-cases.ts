import type { ProCaseDetailResponse, ProCaseItemResponse } from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { TEST_ORGANISATION_ID } from './fake-ids';
import { fakePapers, paperId, type FakePapers } from './fake-papers';

/** Synthetic cases only. */
export const CASE_ID = paperId('0ca01');
export const ITEM_ID = paperId('0ca02');
export const PRO_ID = paperId('0ca03');

export const HR_CASE_PERMISSIONS = [
  'pro_case:view',
  'pro_case:create',
  'pro_case:edit',
  'pro_case:assign',
];
export const PRO_CASE_PERMISSIONS = ['pro_case:view', 'pro_case:process'];

export const caseItem = (changes: Partial<ProCaseItemResponse> = {}): ProCaseItemResponse => ({
  id: ITEM_ID,
  role: 'subject',
  documentId: paperId('0c001'),
  typeCode: 'P-PASSPORT',
  state: 'submitted',
  reference: '••••1905',
  issueDate: '2020-01-01',
  expiryDate: '2020-06-01',
  ...changes,
});

export const proCase = (changes: Partial<ProCaseDetailResponse> = {}): ProCaseDetailResponse => ({
  id: CASE_ID,
  subjectKind: 'person',
  personId: paperId('0b001'),
  personName: 'Imran Qureshi',
  companyOrganisationId: TEST_ORGANISATION_ID,
  companyName: 'Gulf Build',
  companyNameAr: 'الخليج للبناء',
  requestedAction: 'renew_residence_visa',
  status: 'open',
  targetDate: '2020-05-18',
  assignedProUserId: null,
  assignedProName: null,
  initiatedByUserId: paperId('0ca09'),
  createdAt: '2026-01-01T06:00:00.000Z',
  closedAt: null,
  rowVersion: 4,
  items: [caseItem()],
  timeline: [
    {
      kind: 'created',
      toStatus: 'open',
      actorUserId: paperId('0ca09'),
      actorName: 'Hana Resources',
      note: 'Before the site visit',
      paper: null,
      createdAt: '2026-01-01T06:00:00.000Z',
    },
  ],
  ...changes,
});

export interface FakeCases extends FakePapers {
  readonly found?: ProCaseDetailResponse;
}

/** The server of the PRO cases, over that of the papers. */
export function fakeCases(server: FakeCases = {}) {
  const papers = fakePapers(server);
  const found = server.found ?? proCase();
  type Call = (route: { operationId: string }, options?: CallOptions) => Promise<unknown>;
  const held: Call = (route, options) =>
    papers.client.call(route as Parameters<ApiClient['call']>[0], options);
  const call = vi.fn<Call>((route, options = {}) => {
    const { operationId } = route;
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    if (server.refuses?.operationId === operationId) {
      return Promise.reject(refusal(server.refuses.status, server.refuses.code, operationId));
    }
    switch (operationId) {
      case 'listProCases':
        return answer(200, { data: [found], page: { limit: 50, nextCursor: null } });
      case 'getProCase':
        return answer(200, found);
      case 'changeProCase':
      case 'assignProCase':
      case 'removeProCaseItem':
        return answer(200, found);
      case 'listCompanyPros':
        return answer(200, { data: [{ userId: PRO_ID, name: 'Priya Officer' }] });
      case 'renewPersonDocumentForProCase':
        return answer(201, caseItem({ role: 'renewal', state: 'draft' }));
      case 'sharePersonDocumentWithPro':
        return answer(201, found);
      default:
        return held(route, options);
    }
  });
  const client: ApiClient = { ...papers.client, call: call as unknown as ApiClient['call'] };
  const sent = (operationId: string) =>
    call.mock.calls
      .filter(([route]) => route.operationId === operationId)
      .map(([, options]) => options);
  return { client, sent };
}
