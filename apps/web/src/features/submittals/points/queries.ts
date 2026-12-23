/** The points of a revision, read from and written to the API (docs/design/comment-closeout.md). */
import {
  deletePointAnswerRoute,
  deletePointVerdictRoute,
  listPointsRoute,
  putPointAnswerRoute,
  putPointAnswersRoute,
  putPointVerdictRoute,
  type PointsResponse,
  type PutPointAnswerRequest,
  type PutPointVerdictRequest,
  type SubmittalDetail,
} from '@pm/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys } from '../../../api/query-keys';
import { useSignedInUser } from '../../auth/session-context';

/** The first revision has nothing before it, until its own review has sent it back. */
export const hasPoints = ({ revisionNo, state }: SubmittalDetail): boolean =>
  revisionNo > 1 || state === 'returned' || state === 'rejected';

export function usePoints(projectId: string, submittal: SubmittalDetail) {
  const client = useApiClient();
  const user = useSignedInUser();
  const queries = useQueryClient();
  const { id: submittalId, revisionNo } = submittal;
  const params = { projectId, submittalId, revisionNo: String(revisionNo) };
  const submittals = [...projectQueryKeys.detail(user, projectId), 'submittals'] as const;
  const key = [...submittals, 'points', submittalId, revisionNo] as const;

  const answerOf = (data: unknown, operation: string, status: number): PointsResponse => {
    if (typeof data !== 'object' || data === null || !('canAnswer' in data)) {
      throw unexpectedAnswer(operation, status);
    }
    return data as PointsResponse;
  };
  const query = useQuery({
    queryKey: key,
    enabled: hasPoints(submittal),
    queryFn: async ({ signal }) => {
      const { data, status } = await client.call(listPointsRoute, { params, signal });
      return answerOf(data, listPointsRoute.operationId, status);
    },
  });

  /** A verdict changes what a decision seals, so the marks and comments are read again too. */
  const settle = {
    onSuccess: (data: PointsResponse) => {
      queries.setQueryData(key, data);
      void queries.invalidateQueries({ queryKey: [...submittals, 'markup', submittalId] });
    },
    onError: () => queries.invalidateQueries({ queryKey: key }),
  };
  const answer = useMutation({
    mutationFn: async (input: {
      pointId: string;
      body: PutPointAnswerRequest;
      rowVersion: number | undefined;
    }) => {
      const { data, status } = await client.call(putPointAnswerRoute, {
        params: { ...params, pointId: input.pointId },
        body: input.body,
        ...(input.rowVersion !== undefined && { ifMatch: input.rowVersion }),
      });
      return answerOf(data, putPointAnswerRoute.operationId, status);
    },
    ...settle,
  });
  const answerMany = useMutation({
    mutationFn: async (body: PutPointAnswerRequest & { pointIds: string[] }) => {
      const { data, status } = await client.call(putPointAnswersRoute, { params, body });
      return answerOf(data, putPointAnswersRoute.operationId, status);
    },
    ...settle,
  });
  const removeAnswer = useMutation({
    mutationFn: async (input: { pointId: string; rowVersion: number }) => {
      const { data, status } = await client.call(deletePointAnswerRoute, {
        params: { ...params, pointId: input.pointId },
        ifMatch: input.rowVersion,
      });
      return answerOf(data, deletePointAnswerRoute.operationId, status);
    },
    ...settle,
  });
  const judge = useMutation({
    mutationFn: async (input: {
      pointId: string;
      body: PutPointVerdictRequest;
      rowVersion: number | undefined;
    }) => {
      const { data, status } = await client.call(putPointVerdictRoute, {
        params: { ...params, pointId: input.pointId },
        body: input.body,
        ...(input.rowVersion !== undefined && { ifMatch: input.rowVersion }),
      });
      return answerOf(data, putPointVerdictRoute.operationId, status);
    },
    ...settle,
  });
  const unjudge = useMutation({
    mutationFn: async (input: { pointId: string; rowVersion: number }) => {
      const { data, status } = await client.call(deletePointVerdictRoute, {
        params: { ...params, pointId: input.pointId },
        ifMatch: input.rowVersion,
      });
      return answerOf(data, deletePointVerdictRoute.operationId, status);
    },
    ...settle,
  });

  return {
    ...query,
    data: unlessRefused(query.data, query.error),
    answer,
    answerMany,
    removeAnswer,
    judge,
    unjudge,
  };
}
export type Points = ReturnType<typeof usePoints>;
