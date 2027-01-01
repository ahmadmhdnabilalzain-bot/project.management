import type { InspectionDetail, RouteContract } from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { CHOICES, summary } from './fake-inspections';

/** A fake API of the inspection screens: one record, its row and the choices. */
export function inspectionServer(
  record: InspectionDetail,
  rows = [summary(record)],
  canCreate = true,
) {
  const call = vi.fn((route: RouteContract, _options?: unknown) => {
    const answers: Readonly<Record<string, unknown>> = {
      listInspectionRequests: { items: rows, nextCursor: null },
      getInspectionChoices: canCreate
        ? CHOICES
        : { canCreate, disciplines: [], anyDiscipline: false, locations: [], workPackages: [] },
      getInspectionRequest: record,
    };
    return Promise.resolve({ status: 200, data: answers[route.operationId] ?? record });
  });
  return { client: { call } as unknown as ApiClient, call };
}

export const sent = (call: ReturnType<typeof inspectionServer>['call'], operation: string) =>
  call.mock.calls
    .filter(([route]) => route.operationId === operation)
    .map(([, options]) => options);
