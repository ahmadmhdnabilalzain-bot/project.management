import {
  getIncidentRoute,
  incidentChoicesRoute,
  listIncidentsRoute,
  reportIncidentRoute,
  type IncidentChoices,
  type IncidentDetail,
  type IncidentList,
  type IncidentStatus,
  type ReportIncident,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../hse/use-operation-key';

const incidentsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'incidents'] as const;

export function useIncidentList(
  scope: ProjectScope,
  projectId: string,
  status: IncidentStatus | undefined,
) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...incidentsKey(scope, projectId), 'list', status ?? 'all'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<IncidentList> => {
      const answer = await client.call(listIncidentsRoute, {
        signal,
        params: { projectId },
        query: { status, cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(listIncidentsRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Refused to who may not report: then no report is offered. */
export function useIncidentChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...incidentsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<IncidentChoices> => {
      const answer = await client.call(incidentChoicesRoute, { signal, params: { projectId } });
      if (!('companies' in answer.data)) {
        throw unexpectedAnswer(incidentChoicesRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useIncident(scope: ProjectScope, projectId: string, incidentId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...incidentsKey(scope, projectId), 'one', incidentId],
    queryFn: async ({ signal }): Promise<IncidentDetail> => {
      const answer = await client.call(getIncidentRoute, {
        signal,
        params: { projectId, incidentId },
      });
      if (!('cases' in answer.data)) {
        throw unexpectedAnswer(getIncidentRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useReportIncident(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: ReportIncident): Promise<IncidentDetail> => {
      const answer = await client.call(reportIncidentRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(body),
      });
      if (!('cases' in answer.data)) {
        throw unexpectedAnswer(reportIncidentRoute.operationId, answer.status);
      }
      return answer.data;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: incidentsKey(scope, projectId) }),
  });
}
