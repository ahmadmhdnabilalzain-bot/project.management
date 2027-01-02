import {
  createSubmissionPlanItemRoute,
  getSubmissionPlanChoicesRoute,
  importSubmissionPlanRoute,
  listSubmissionPlanRoute,
  listSubmittalsRoute,
  type RouteContract,
  saveSubmissionPlanItemRoute,
  type SubmissionPlanItem,
  withdrawSubmissionPlanItemRoute,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { submittal } from './fake-submittals';

/** Synthetic submissions only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

export function planItem(changes: Partial<SubmissionPlanItem> = {}): SubmissionPlanItem {
  return {
    id: id('05c01'),
    kind: 'mas',
    titleEn: 'Fire alarm detectors',
    titleAr: 'كواشف إنذار الحريق',
    systemId: id('05c02'),
    systemCode: 'FA-1',
    responsibleOrgId: id('0000a'),
    responsibleName: 'North Build',
    subcontractorOrgId: null,
    subcontractorName: null,
    plannedSubmitDate: '2027-03-10',
    reviewDays: 14,
    leadTimeDays: 50,
    requiredOnSiteDate: '2027-05-20',
    latestSubmitDate: '2027-03-03',
    plannedTooLate: true,
    submittalId: null,
    status: 'planned',
    progress: 'late',
    mayEdit: true,
    rowVersion: 3,
    ...changes,
  };
}

export interface FakePlan {
  rows?: readonly SubmissionPlanItem[];
  mayAdd?: boolean;
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
}

export function fakeSubmissionPlan(server: FakePlan = {}) {
  const rows = server.rows ?? [planItem()];
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}) => {
    const answer = (status: number, data: unknown) => Promise.resolve({ status, data });
    switch (route.operationId) {
      case listSubmissionPlanRoute.operationId:
        return answer(200, { data: rows, mayAdd: server.mayAdd ?? true });
      case getSubmissionPlanChoicesRoute.operationId:
        return answer(200, {
          systems: [{ id: id('05c02'), code: 'FA-1' }],
          subcontractors: [{ organisationId: id('0000c'), name: 'Cool Air Works' }],
        });
      case listSubmittalsRoute.operationId:
        return answer(200, {
          data: [submittal({ ref: 'MT-MAS-AR-014', titleEn: 'Detectors, type A' })],
          page: { limit: 100, nextCursor: null },
        });
      default: {
        if (server.refuseChanges) return Promise.reject(server.refuseChanges);
        if (route.operationId === createSubmissionPlanItemRoute.operationId) {
          return answer(201, planItem());
        }
        if (
          route.operationId === saveSubmissionPlanItemRoute.operationId ||
          route.operationId === withdrawSubmissionPlanItemRoute.operationId
        ) {
          return answer(200, planItem());
        }
        if (route.operationId === importSubmissionPlanRoute.operationId) {
          return answer(200, { added: 2, ignoredColumns: ['notes'] });
        }
        throw new Error(`The fake does not answer ${route.operationId}.`);
      }
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
