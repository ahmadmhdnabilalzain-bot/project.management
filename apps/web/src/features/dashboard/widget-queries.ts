import {
  getDefaultDashboardRoute,
  getWidgetDataRoute,
  type DefaultDashboard,
  type WidgetData,
} from '@pm/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { pollEvery } from '../../api/polling';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { usePersonsOwnRequest } from '../../api/use-own-request';
import type { Language } from '../../i18n/resources';

/** Someone else can decide a step at any time, and no notice says that it left a widget. */
const widgetInterval = pollEvery(60_000);

/** Under the project's key, so what changes the project reads these again. */
const dashboardKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'dashboard'] as const;

export function useDashboard(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: dashboardKey(scope, projectId),
    queryFn: async ({ signal }): Promise<DefaultDashboard> => {
      const { data, status } = await client.call(getDefaultDashboardRoute, {
        signal,
        params: { projectId },
      });
      if (!('widgets' in data)) {
        throw unexpectedAnswer(getDefaultDashboardRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useWidgetData(
  scope: ProjectScope,
  projectId: string,
  widgetId: string,
  language: Language,
) {
  const client = useApiClient();
  const queries = useQueryClient();
  const queryKey = [...dashboardKey(scope, projectId), widgetId, language] as const;
  const person = usePersonsOwnRequest();
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<WidgetData> => {
      const { data, status } = await client.call(getWidgetDataRoute, {
        signal,
        params: { projectId, widgetId },
        query: { language },
        isBackground: person.isBackground(queries.getQueryState(queryKey)),
      });
      if (!('widgetId' in data)) throw unexpectedAnswer(getWidgetDataRoute.operationId, status);
      return data;
    },
    refetchInterval: widgetInterval,
  });
  return {
    ...query,
    data: unlessRefused(query.data, query.error),
    retry: () => person.ask(query.refetch),
  };
}
