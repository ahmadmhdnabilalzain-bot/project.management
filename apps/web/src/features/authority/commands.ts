/** Every change the screens make, each at the version the person saw. */
import {
  acceptAuthorityDocumentRoute,
  addAuthorityAttendeeRoute,
  cancelAuthorityVisitRoute,
  changeAuthorityPenaltyStatusRoute,
  closeAuthorityActionRoute,
  createAuthorityPenaltyRoute,
  createAuthorityVisitRoute,
  decideWorkflowStepRoute,
  holdAuthorityVisitRoute,
  markAuthorityActionDoneRoute,
  patchAuthorityRequirementRoute,
  recordAuthorityPenaltyAmountRoute,
  recordAuthorityVisitResultRoute,
  refreshAuthorityRequirementsRoute,
  reopenAuthorityActionRoute,
  requestAuthorityReinspectionRoute,
  requestAuthorityWaiverRoute,
  scheduleAuthorityVisitRoute,
  takeOverAuthorityVisitRoute,
  uploadAuthorityDocumentRoute,
  type AuthorityAttendeeInput,
  type AuthorityDocumentRequest,
  type AuthorityPenaltyAmountInput,
  type AuthorityPenaltyCreate,
  type AuthorityPenaltyStatusChange,
  type AuthorityRequirementPatch,
  type AuthorityVisitCreate,
  type AuthorityVisitResultRequest,
  type AuthorityVisitSchedule,
} from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import type { ApiClient } from '../../api/client';
import type { ProjectScope } from '../../api/query-keys';
import { useOperationKey } from '../../api/use-operation-key';
import { authorityKey } from './queries';

export type Command =
  | { kind: 'refresh' }
  | { kind: 'patch'; requirementId: string; version: number; body: AuthorityRequirementPatch }
  | { kind: 'file'; requirementId: string; version: number; body: AuthorityDocumentRequest }
  | { kind: 'accept'; requirementId: string; version: number }
  | { kind: 'waive'; requirementId: string; version: number; reason: string }
  | { kind: 'decide'; stepId: string; version: number; outcome: 'approved' | 'rejected' }
  | { kind: 'request'; body: AuthorityVisitCreate }
  | { kind: 'schedule'; inspectionId: string; version: number; body: AuthorityVisitSchedule }
  | { kind: 'held'; inspectionId: string; version: number }
  | { kind: 'cancel'; inspectionId: string; version: number; reason: string }
  | { kind: 'result'; inspectionId: string; version: number; body: AuthorityVisitResultRequest }
  | { kind: 'reinspect'; inspectionId: string }
  | { kind: 'takeOver'; inspectionId: string; orgId: string }
  | { kind: 'attend'; inspectionId: string; body: AuthorityAttendeeInput }
  | { kind: 'done' | 'confirm'; actionId: string; version: number }
  | { kind: 'reopen'; actionId: string; version: number; reason: string }
  | { kind: 'penalty'; inspectionId: string; body: AuthorityPenaltyCreate }
  | {
      kind: 'penaltyStatus';
      penaltyId: string;
      version: number;
      body: AuthorityPenaltyStatusChange;
    }
  | { kind: 'amount'; penaltyId: string; version: number; body: AuthorityPenaltyAmountInput };

/** Sends one command; the answer is read again by the queries, so only a new id is returned. */
async function send(
  client: ApiClient,
  projectId: string,
  command: Command,
  idempotencyKey: string,
): Promise<string | undefined> {
  const idOf = (answer: { data: object }) =>
    'id' in answer.data ? String(answer.data.id) : undefined;
  const at = { projectId };
  switch (command.kind) {
    case 'refresh':
      await client.call(refreshAuthorityRequirementsRoute, { params: at });
      return undefined;
    case 'patch':
    case 'file':
    case 'accept':
    case 'waive': {
      const params = { ...at, requirementId: command.requirementId };
      const versioned = { params, ifMatch: command.version };
      if (command.kind === 'patch') {
        await client.call(patchAuthorityRequirementRoute, { ...versioned, body: command.body });
      } else if (command.kind === 'file') {
        await client.call(uploadAuthorityDocumentRoute, {
          ...versioned,
          body: command.body,
          idempotencyKey,
        });
      } else if (command.kind === 'accept') {
        await client.call(acceptAuthorityDocumentRoute, { ...versioned, idempotencyKey });
      } else {
        await client.call(requestAuthorityWaiverRoute, {
          ...versioned,
          body: { reason: command.reason },
          idempotencyKey,
        });
      }
      return undefined;
    }
    case 'decide':
      await client.call(decideWorkflowStepRoute, {
        params: { ...at, stepId: command.stepId },
        body: { outcome: command.outcome },
        ifMatch: command.version,
        idempotencyKey,
      });
      return undefined;
    case 'request':
      return idOf(
        await client.call(createAuthorityVisitRoute, {
          params: at,
          body: command.body,
          idempotencyKey,
        }),
      );
    case 'schedule':
    case 'held':
    case 'cancel':
    case 'result': {
      const versioned = {
        params: { ...at, inspectionId: command.inspectionId },
        ifMatch: command.version,
        idempotencyKey,
      };
      if (command.kind === 'schedule') {
        await client.call(scheduleAuthorityVisitRoute, { ...versioned, body: command.body });
      } else if (command.kind === 'held') {
        await client.call(holdAuthorityVisitRoute, versioned);
      } else if (command.kind === 'cancel') {
        await client.call(cancelAuthorityVisitRoute, {
          ...versioned,
          body: { reason: command.reason },
        });
      } else {
        await client.call(recordAuthorityVisitResultRoute, { ...versioned, body: command.body });
      }
      return undefined;
    }
    case 'reinspect':
      return idOf(
        await client.call(requestAuthorityReinspectionRoute, {
          params: { ...at, inspectionId: command.inspectionId },
          idempotencyKey,
        }),
      );
    case 'takeOver':
      await client.call(takeOverAuthorityVisitRoute, {
        params: { ...at, inspectionId: command.inspectionId },
        body: { orgId: command.orgId },
        idempotencyKey,
      });
      return undefined;
    case 'attend':
      await client.call(addAuthorityAttendeeRoute, {
        params: { ...at, inspectionId: command.inspectionId },
        body: command.body,
        idempotencyKey,
      });
      return undefined;
    case 'done':
    case 'confirm':
    case 'reopen': {
      const versioned = {
        params: { ...at, actionId: command.actionId },
        ifMatch: command.version,
        idempotencyKey,
      };
      if (command.kind === 'reopen') {
        await client.call(reopenAuthorityActionRoute, {
          ...versioned,
          body: { reason: command.reason },
        });
      } else {
        await client.call(
          command.kind === 'done' ? markAuthorityActionDoneRoute : closeAuthorityActionRoute,
          versioned,
        );
      }
      return undefined;
    }
    case 'penalty':
      await client.call(createAuthorityPenaltyRoute, {
        params: { ...at, inspectionId: command.inspectionId },
        body: command.body,
        idempotencyKey,
      });
      return undefined;
    case 'penaltyStatus':
      await client.call(changeAuthorityPenaltyStatusRoute, {
        params: { ...at, penaltyId: command.penaltyId },
        body: command.body,
        ifMatch: command.version,
        idempotencyKey,
      });
      return undefined;
    case 'amount':
      await client.call(recordAuthorityPenaltyAmountRoute, {
        params: { ...at, penaltyId: command.penaltyId },
        body: command.body,
        ifMatch: command.version,
      });
      return undefined;
  }
}

/** One mutation for the feature: whatever it changes, everything of the area is read again. */
export function useAuthorityCommand(scope: ProjectScope, projectId: string) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: (command: Command) => send(client, projectId, command, keyFor([command])),
    onSettled: () => queries.invalidateQueries({ queryKey: authorityKey(scope, projectId) }),
  });
}

export type AuthorityMutation = ReturnType<typeof useAuthorityCommand>;
