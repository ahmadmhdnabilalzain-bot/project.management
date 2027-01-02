import {
  acceptRequiredSubmittalRoute,
  type AcceptRequiredSubmittal,
  type BookQuery,
  type BookReadingResponse,
  listRequiredSubmittalsRoute,
  readSpecificationBookRoute,
  type RequiredSubmittals,
  withdrawRequiredSubmittalRoute,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';

/** Under the project's key, so it is dropped with the project's own answers. */
const requiredKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'required-submittals'] as const;

export function useRequiredSubmittals(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...requiredKey(scope, projectId), 'list'],
    queryFn: async ({ signal }): Promise<RequiredSubmittals> => {
      const { data, status } = await client.call(listRequiredSubmittalsRoute, {
        signal,
        params: { projectId },
      });
      if (!('data' in data)) {
        throw unexpectedAnswer(listRequiredSubmittalsRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useBookReading(scope: ProjectScope, projectId: string, book: BookQuery) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...requiredKey(scope, projectId), 'reading', book],
    queryFn: async ({ signal }): Promise<BookReadingResponse> => {
      const { data, status } = await client.call(readSpecificationBookRoute, {
        signal,
        params: { projectId },
        query: book,
      });
      if (!('lines' in data)) {
        throw unexpectedAnswer(readSpecificationBookRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useAcceptLine(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: AcceptRequiredSubmittal) => {
      await client.call(acceptRequiredSubmittalRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(['accept', body]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: requiredKey(scope, projectId) }),
  });
}

export function useWithdrawLine(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (requiredSubmittalId: string) => {
      await client.call(withdrawRequiredSubmittalRoute, {
        params: { projectId, requiredSubmittalId },
        idempotencyKey: keyFor(['withdraw', requiredSubmittalId]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: requiredKey(scope, projectId) }),
  });
}
