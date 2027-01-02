/** The two calls of a signed result: fixing what is signed, then recording the decision. */
import {
  decideWorkflowStepRoute,
  putCommentActionsRoute,
  type InspectionDetail,
  type PutCommentActionsRequest,
  type SignatureChallengeRequest,
  type SignatureChallengeResponse,
  type StepDecisionBody,
} from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { useSigningChallenge } from '../submittals/submittal-queries';
import { inspectionsKey } from './queries';

export interface AskedRelease {
  readonly record: InspectionDetail;
  /** Without the signature. */
  readonly body: StepDecisionBody;
  readonly actions: PutCommentActionsRequest['actions'];
  readonly intentCode: SignatureChallengeRequest['intentCode'];
}

/**
 * The actions of an approval with comments are saved first, which gives the record a new version:
 * the request to sign is then made for that version.
 */
export function useReleaseRequest(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const challenge = useSigningChallenge(projectId);
  return useMutation({
    mutationFn: async (asked: AskedRelease): Promise<SignatureChallengeResponse> => {
      const { record, body, actions, intentCode } = asked;
      const step = record.openStep;
      if (step === null) throw new Error('No step is open for this result.');
      let { rowVersion } = record;
      if (body.outcome === 'approved_with_comments') {
        const saved = await client.call(putCommentActionsRoute, {
          params: { projectId, inspectionId: record.id },
          ifMatch: rowVersion,
          body: { actions },
        });
        if (!('rowVersion' in saved.data)) {
          throw unexpectedAnswer(putCommentActionsRoute.operationId, saved.status);
        }
        rowVersion = saved.data.rowVersion;
      }
      return challenge.mutateAsync({
        rowVersion,
        body: {
          recordType: 'wir',
          recordId: record.id,
          stepId: step.stepId,
          intentCode,
          outcome: body.outcome,
          ...(body.comment === undefined ? {} : { comment: body.comment }),
        },
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: inspectionsKey(scope, projectId) }),
  });
}

export function useSignedDecision(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({
      step,
      body,
    }: {
      readonly step: NonNullable<InspectionDetail['openStep']>;
      readonly body: StepDecisionBody;
    }): Promise<void> => {
      await client.call(decideWorkflowStepRoute, {
        params: { projectId, stepId: step.stepId },
        body,
        ifMatch: step.rowVersion,
        // One request to sign is one decision: sending it again is the same command.
        idempotencyKey: body.signature?.challengeId ?? crypto.randomUUID(),
      });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: inspectionsKey(scope, projectId) }),
  });
}
