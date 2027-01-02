import {
  addSampleLogEntryRoute,
  getMaterialSampleChoicesRoute,
  getMaterialSampleRoute,
  saveMaterialSampleRoute,
  type MaterialSample,
  type MaterialSampleChoices,
  type MaterialSampleFields,
  type SampleLogEntryRequest,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ApiError } from '../../api/errors';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { submittalsKey } from '../submittals/submittal-queries';

/** Under the submittals' key: a change of the submittal reads its sample again too. */
const sampleKey = (scope: ProjectScope, projectId: string, submittalId: string) =>
  [...submittalsKey(scope, projectId), submittalId, 'sample'] as const;

/** `null` while the draft has no sample details yet. */
export function useSample(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: sampleKey(scope, projectId, submittalId),
    queryFn: async ({ signal }): Promise<MaterialSample | null> => {
      try {
        const { data, status } = await client.call(getMaterialSampleRoute, {
          signal,
          params: { projectId, submittalId },
        });
        if (!('sample' in data)) {
          throw unexpectedAnswer(getMaterialSampleRoute.operationId, status);
        }
        return data;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useSampleChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...submittalsKey(scope, projectId), 'sample-choices'],
    queryFn: async ({ signal }): Promise<MaterialSampleChoices> => {
      const { data, status } = await client.call(getMaterialSampleChoicesRoute, {
        signal,
        params: { projectId },
      });
      if (!('organisations' in data)) {
        throw unexpectedAnswer(getMaterialSampleChoicesRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/** Whatever a change answers, the record and its sample are read again. */
function useRefresh(scope: ProjectScope, projectId: string) {
  const queries = useQueryClient();
  return () => queries.invalidateQueries({ queryKey: submittalsKey(scope, projectId) });
}

export function useSaveSample(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({
      body,
      rowVersion,
    }: {
      readonly body: MaterialSampleFields;
      readonly rowVersion: number;
    }): Promise<void> => {
      await client.call(saveMaterialSampleRoute, {
        params: { projectId, submittalId },
        body,
        ifMatch: rowVersion,
      });
    },
    onSettled: refresh,
  });
}

export function useAddLogEntry(scope: ProjectScope, projectId: string, submittalId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: SampleLogEntryRequest): Promise<void> => {
      await client.call(addSampleLogEntryRoute, {
        params: { projectId, submittalId },
        body,
        idempotencyKey: keyFor(['sample-log', submittalId, body]),
      });
    },
    onSettled: refresh,
  });
}
