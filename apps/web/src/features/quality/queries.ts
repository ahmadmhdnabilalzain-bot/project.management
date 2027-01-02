import {
  acceptCommentActionRoute,
  cancelInspectionRoute,
  completeCommentActionRoute,
  createInspectionRoute,
  decideWorkflowStepRoute,
  editInspectionRoute,
  getInspectionRoute,
  inspectionChoicesRoute,
  inspectionSlotRoute,
  listInspectionsRoute,
  newInspectionAttemptRoute,
  putCommentActionsRoute,
  putInspectionChecklistRoute,
  submitInspectionRoute,
  type CreateInspectionRequest,
  type EditInspectionRequest,
  type InspectionChoices,
  type InspectionDetail,
  type InspectionList,
  type InspectionSlotRequest,
  type InspectionStatus,
  type PutChecklistRequest,
  type PutCommentActionsRequest,
  type StepDecisionBody,
  type SubmitInspectionRequest,
} from '@pm/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import { unexpectedAnswer, unlessRefused } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { projectQueryKeys, type ProjectScope } from '../../api/query-keys';

export const inspectionsKey = (scope: ProjectScope, projectId: string) =>
  [...projectQueryKeys.detail(scope, projectId), 'inspections'] as const;

export function useInspectionList(
  scope: ProjectScope,
  projectId: string,
  status: InspectionStatus | undefined,
) {
  const client = useApiClient();
  const query = useInfiniteQuery({
    queryKey: [...inspectionsKey(scope, projectId), 'list', status ?? 'all'],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }): Promise<InspectionList> => {
      const answer = await client.call(listInspectionsRoute, {
        signal,
        params: { projectId },
        query: { status, cursor: pageParam === '' ? undefined : pageParam },
      });
      if (!('items' in answer.data)) {
        throw unexpectedAnswer(listInspectionsRoute.operationId, answer.status);
      }
      return answer.data;
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

export function useInspectionChoices(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  return useQuery({
    queryKey: [...inspectionsKey(scope, projectId), 'choices'],
    queryFn: async ({ signal }): Promise<InspectionChoices> => {
      const answer = await client.call(inspectionChoicesRoute, { signal, params: { projectId } });
      if (!('canCreate' in answer.data)) {
        throw unexpectedAnswer(inspectionChoicesRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
}

export function useInspection(scope: ProjectScope, projectId: string, inspectionId: string) {
  const client = useApiClient();
  const query = useQuery({
    queryKey: [...inspectionsKey(scope, projectId), 'one', inspectionId],
    queryFn: async ({ signal }): Promise<InspectionDetail> => {
      const answer = await client.call(getInspectionRoute, {
        signal,
        params: { projectId, inspectionId },
      });
      if (!('checklist' in answer.data)) {
        throw unexpectedAnswer(getInspectionRoute.operationId, answer.status);
      }
      return answer.data;
    },
  });
  return { ...query, data: unlessRefused(query.data, query.error) };
}

/**
 * One key per thing the person asks for: asking again after a lost answer sends the same key, so
 * the server does it once.
 */
function useOperationKey(): (operation: unknown) => string {
  const last = useRef<{ readonly of: string; readonly key: string }>(undefined);
  return useCallback((operation) => {
    const of = JSON.stringify(operation);
    if (last.current?.of !== of) last.current = { of, key: crypto.randomUUID() };
    return last.current.key;
  }, []);
}

/** A change to one request, at the version the person saw. */
export type Command =
  | { readonly kind: 'edit'; readonly body: EditInspectionRequest }
  | { readonly kind: 'checklist'; readonly body: PutChecklistRequest }
  | { readonly kind: 'submit'; readonly body: SubmitInspectionRequest }
  | { readonly kind: 'slot'; readonly body: InspectionSlotRequest }
  | { readonly kind: 'cancel'; readonly reason: string }
  | { readonly kind: 'attempt' }
  | { readonly kind: 'done' | 'accept'; readonly actionId: string };

export function useInspectionCommand(scope: ProjectScope, projectId: string, inspectionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      command,
      rowVersion,
    }: {
      readonly command: Command;
      readonly rowVersion: number;
    }): Promise<void> => {
      const params = { projectId, inspectionId };
      const versioned = { params, ifMatch: rowVersion };
      const once = { ...versioned, idempotencyKey: keyFor([inspectionId, rowVersion, command]) };
      switch (command.kind) {
        case 'edit':
          await client.call(editInspectionRoute, { ...versioned, body: command.body });
          return;
        case 'checklist':
          await client.call(putInspectionChecklistRoute, { ...versioned, body: command.body });
          return;
        case 'submit':
          await client.call(submitInspectionRoute, { ...once, body: command.body });
          return;
        case 'slot':
          await client.call(inspectionSlotRoute, { ...once, body: command.body });
          return;
        case 'cancel':
          await client.call(cancelInspectionRoute, { ...once, body: { reason: command.reason } });
          return;
        case 'attempt':
          await client.call(newInspectionAttemptRoute, { ...once, body: {} });
          return;
        case 'done':
        case 'accept':
          await client.call(
            command.kind === 'done' ? completeCommentActionRoute : acceptCommentActionRoute,
            { ...once, params: { ...params, actionId: command.actionId }, body: {} },
          );
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: inspectionsKey(scope, projectId) }),
  });
}

export function useCreateInspection(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (body: CreateInspectionRequest): Promise<string> => {
      const answer = await client.call(createInspectionRoute, {
        params: { projectId },
        body,
        idempotencyKey: keyFor(body),
      });
      if (!('id' in answer.data)) {
        throw unexpectedAnswer(createInspectionRoute.operationId, answer.status);
      }
      return answer.data.id;
    },
    onSettled: () => queries.invalidateQueries({ queryKey: inspectionsKey(scope, projectId) }),
  });
}

/**
 * The result. The actions of an approval with comments are saved on the request first; the
 * decision itself belongs to the approval engine.
 */
export function useRecordResult(scope: ProjectScope, projectId: string, inspectionId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async ({
      record,
      body,
      actions,
    }: {
      readonly record: InspectionDetail;
      readonly body: StepDecisionBody;
      readonly actions: PutCommentActionsRequest['actions'];
    }): Promise<void> => {
      const step = record.openStep;
      if (step === null) return;
      if (body.outcome === 'approved_with_comments') {
        await client.call(putCommentActionsRoute, {
          params: { projectId, inspectionId },
          ifMatch: record.rowVersion,
          body: { actions },
        });
      }
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId: step.stepId },
        body,
        ifMatch: step.rowVersion,
        idempotencyKey: keyFor([step, body]),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: inspectionsKey(scope, projectId) }),
  });
}
