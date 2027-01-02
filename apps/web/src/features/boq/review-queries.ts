import {
  createBoqCommentRoute,
  createBoqRevisionRoute,
  decideWorkflowStepRoute,
  getBoqComparisonRoute,
  listBoqCommentsRoute,
  putBoqCommentAnswerRoute,
  putBoqCommentDecisionRoute,
  submitBoqBillRoute,
  type BoqBillDetail,
  type BoqComment,
  type BoqCommentList,
  type BoqComparison,
  type RaiseBoqComment,
  type StepDecisionBody,
} from '@pm/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { boqKey, useRefresh } from './boq-queries';

/** Send the draft for review, or open the next revision of a returned bill. */
export function useBillStep(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({ step, revisionNo }: { step: 'submit' | 'revise'; revisionNo: number }) => {
      const route = step === 'submit' ? submitBoqBillRoute : createBoqRevisionRoute;
      await client.call(route, {
        params: { projectId, billId },
        idempotencyKey: keyFor([step, billId, revisionNo]),
      });
    },
    onSettled: refresh,
  });
}

export function useDecideBill(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      step,
      body,
    }: {
      step: NonNullable<BoqBillDetail['openStep']>;
      body: StepDecisionBody;
    }) => {
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId: step.stepId },
        body,
        ifMatch: step.rowVersion,
        idempotencyKey: keyFor([step, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useComments(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'comments'],
    // A comment on a price may be among them, so they are kept no longer than the visit.
    gcTime: 0,
    queryFn: async ({ signal }): Promise<BoqCommentList> => {
      const { data, status } = await client.call(listBoqCommentsRoute, {
        signal,
        params: { projectId, billId },
      });
      if (!('comments' in data)) throw unexpectedAnswer(listBoqCommentsRoute.operationId, status);
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useComparison(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...boqKey(scope, projectId), billId, 'comparison'],
    queryFn: async ({ signal }): Promise<BoqComparison> => {
      const { data, status } = await client.call(getBoqComparisonRoute, {
        signal,
        params: { projectId, billId },
      });
      if (!('changes' in data)) {
        throw unexpectedAnswer(getBoqComparisonRoute.operationId, status);
      }
      return data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useRaiseComment(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: RaiseBoqComment) => {
      await client.call(createBoqCommentRoute, {
        params: { projectId, billId },
        body,
        idempotencyKey: keyFor(['comment', billId, body]),
      });
    },
    onSettled: refresh,
  });
}

export function useAnswerComment(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ comment, answer }: { comment: BoqComment; answer: string }) => {
      await client.call(putBoqCommentAnswerRoute, {
        params: { projectId, billId, commentId: comment.id },
        body: { answer },
        ifMatch: comment.rowVersion,
      });
    },
    onSettled: refresh,
  });
}

export function useJudgeAnswer(scope: ProjectScope, projectId: string, billId: string) {
  const client = useApiClient();
  const refresh = useRefresh(scope, projectId);
  return useMutation({
    mutationFn: async ({ comment, accepted }: { comment: BoqComment; accepted: boolean }) => {
      await client.call(putBoqCommentDecisionRoute, {
        params: { projectId, billId, commentId: comment.id },
        body: { accepted },
        ifMatch: comment.rowVersion,
      });
    },
    onSettled: refresh,
  });
}
