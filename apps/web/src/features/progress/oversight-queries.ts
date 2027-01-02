import {
  alertsWidgetSchema,
  getWidgetDataRoute,
  handoverWidgetSchema,
  type AlertsWidget,
  type HandoverWidget,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

interface Tiles {
  readonly W36: HandoverWidget;
  readonly W37: AlertsWidget;
}

const SHAPES: { readonly [Id in keyof Tiles]: { parse: (data: unknown) => Tiles[Id] } } = {
  W36: handoverWidgetSchema,
  W37: alertsWidgetSchema,
};

/** One tile's data from the dashboard's own route, held against the widget's shape. */
export function useTile<Id extends keyof Tiles>(
  scope: ProjectScope,
  projectId: string,
  widgetId: Id,
  isWanted: boolean,
) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...projectQueryKeys.detail(scope, projectId), 'progress', 'widget', widgetId],
    enabled: isWanted,
    queryFn: async ({ signal }): Promise<Tiles[Id] | null> => {
      const answer: RouteResult<typeof getWidgetDataRoute> = await client.call(getWidgetDataRoute, {
        signal,
        params: { projectId, widgetId },
      });
      if (answer.status !== 200) {
        throw unexpectedAnswer(getWidgetDataRoute.operationId, answer.status);
      }
      return answer.data.status === 'ready' ? SHAPES[widgetId].parse(answer.data.data) : null;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}
