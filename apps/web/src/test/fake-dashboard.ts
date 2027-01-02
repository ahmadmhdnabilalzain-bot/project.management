import {
  type BallInCourtWidget,
  getDefaultDashboardRoute,
  getWidgetDataRoute,
  type BlockersWidget,
  type ClaimStatusWidget,
  type DashboardWidget,
  type LatestMinutesWidget,
  type MeetingsWidget,
  type NocWidget,
  type OrganisationWidget,
  type RegisterWidget,
  type HandoverPrerequisitesWidget,
  type RouteContract,
  type VariationsWidget,
  type WorkListWidget,
} from '@pm/contracts';
import type { ApiClient, CallOptions } from '../api/client';
import { TEST_PROJECT } from './fake-ids';

/** Synthetic records only. */
export function testWidget(
  id: string,
  title: string,
  status: DashboardWidget['status'] = 'ready',
): DashboardWidget {
  return { id, version: 2, class: 'list', title: { en: title, ar: `${title} (ar)` }, status };
}

export function testWorkRow(
  number: number,
  changes: Partial<WorkListWidget['items'][number]> = {},
): WorkListWidget['items'][number] {
  const id = `0190c7a1-0000-7000-8000-${String(number).padStart(12, '0')}`;
  return {
    recordId: id,
    recordType: 'submittal',
    kind: 'consultantReview',
    typeLabel: 'Submittal',
    reference: `MT1-MAS-${String(number).padStart(4, '0')}`,
    title: `Stone sample ${String(number)}`,
    status: 'in_review',
    dueAt: null,
    overdue: false,
    link: `/projects/${TEST_PROJECT.projectId}/document-control/submittals/${id}`,
    ...changes,
  };
}

export function testCourtRow(
  number: number,
  changes: Partial<BallInCourtWidget['items'][number]> = {},
): BallInCourtWidget['items'][number] {
  return {
    ...testWorkRow(number),
    holders: ['Gulf Design Consultants'],
    people: [],
    since: '2026-12-10T06:00:00.000000Z',
    ...changes,
  };
}

export interface FakeDashboard {
  widgets: DashboardWidget[];
  lists: Partial<
    Record<
      string,
      | WorkListWidget
      | BallInCourtWidget
      | RegisterWidget
      | MeetingsWidget
      | BlockersWidget
      | ClaimStatusWidget
      | LatestMinutesWidget
      | VariationsWidget
      | NocWidget
      | OrganisationWidget
      | HandoverPrerequisitesWidget
    >
  >;
  /** By operation id, or by widget id for one widget's data. */
  failures: Partial<Record<string, Error>>;
}

export function fakeDashboard(
  widgets: DashboardWidget[],
  lists: FakeDashboard['lists'] = {},
): FakeDashboard {
  return { widgets, lists, failures: {} };
}

/** An API client that answers the dashboard routes and refuses every other one. */
export function dashboardClient(fake: FakeDashboard): ApiClient {
  const call = (route: RouteContract, options: CallOptions): Promise<unknown> => {
    const { operationId } = route;
    const widgetId = options.params?.['widgetId'] ?? '';
    const failure = fake.failures[operationId] ?? fake.failures[widgetId];
    if (failure) return Promise.reject(failure);
    if (operationId === getDefaultDashboardRoute.operationId) {
      return Promise.resolve({ status: 200, data: { widgets: fake.widgets } });
    }
    const list = fake.lists[widgetId];
    if (operationId !== getWidgetDataRoute.operationId || !list) {
      return Promise.reject(new Error(`No fake answer for ${operationId} ${widgetId}`));
    }
    return Promise.resolve({
      status: 200,
      data: {
        widgetId,
        widgetVersion: 2,
        status: 'ready',
        data: list,
        meta: { source: 'live', computedAt: '2026-12-22T10:00:00.000Z', durationMs: 3 },
      },
    });
  };
  return {
    call: call as ApiClient['call'],
    file: () => Promise.reject(new Error('The dashboard reads no file.')),
  };
}
