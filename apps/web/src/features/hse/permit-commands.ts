import {
  acceptPermitRoute,
  acknowledgeConflictRoute,
  addPermitReadingRoute,
  closePermitRoute,
  decideWorkflowStepRoute,
  editPermitRoute,
  putPermitTeamRoute,
  liftPermitSuspensionRoute,
  renewPermitRoute,
  requestPermitRenewalRoute,
  submitPermitRoute,
  suspendPermitRoute,
  type AddPermitReading,
  type EditPermit,
  type PermitDetail,
  type PutPermitTeam,
  type StepDecisionBody,
} from '@pm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import type { ProjectScope } from '../../api/query-keys';
import { permitsKey } from './permit-queries';
import { useOperationKey } from './use-operation-key';

/** One thing done to a permit. */
export type PermitCommand =
  | { readonly kind: 'accept' | 'lift' }
  | { readonly kind: 'submit'; readonly teamInducted: boolean }
  | { readonly kind: 'acknowledge'; readonly conflictingPermitId: string; readonly reason: string }
  | { readonly kind: 'suspend'; readonly reason: string }
  | { readonly kind: 'close'; readonly handbackNote: string }
  | { readonly kind: 'requestRenewal' | 'renew'; readonly validTo: string }
  | { readonly kind: 'decide'; readonly body: StepDecisionBody }
  | { readonly kind: 'files'; readonly files: NonNullable<EditPermit['files']> }
  | { readonly kind: 'team'; readonly members: PutPermitTeam['members'] }
  | { readonly kind: 'reading'; readonly reading: AddPermitReading };

export function usePermitCommand(scope: ProjectScope, projectId: string, permit: PermitDetail) {
  const client = useApiClient();
  const queries = useQueryClient();
  const keyFor = useOperationKey();
  return useMutation({
    mutationFn: async (command: PermitCommand): Promise<void> => {
      const idempotencyKey = keyFor([permit.id, permit.rowVersion, command]);
      const once = {
        params: { projectId, permitId: permit.id },
        ifMatch: permit.rowVersion,
        idempotencyKey,
      };
      const versioned = { params: once.params, ifMatch: once.ifMatch };
      switch (command.kind) {
        case 'files':
          await client.call(editPermitRoute, { ...versioned, body: { files: command.files } });
          return;
        case 'team':
          await client.call(putPermitTeamRoute, {
            ...versioned,
            body: { members: command.members },
          });
          return;
        case 'reading':
          await client.call(addPermitReadingRoute, { ...once, body: command.reading });
          return;
        case 'accept':
          await client.call(acceptPermitRoute, { ...once, body: {} });
          return;
        case 'lift':
          await client.call(liftPermitSuspensionRoute, { ...once, body: {} });
          return;
        case 'submit':
          await client.call(submitPermitRoute, {
            ...once,
            body: { teamInducted: command.teamInducted },
          });
          return;
        case 'acknowledge': {
          const { conflictingPermitId, reason } = command;
          await client.call(acknowledgeConflictRoute, {
            ...once,
            body: { conflictingPermitId, reason },
          });
          return;
        }
        case 'suspend':
          await client.call(suspendPermitRoute, { ...once, body: { reason: command.reason } });
          return;
        case 'close':
          await client.call(closePermitRoute, {
            ...once,
            body: { handbackNote: command.handbackNote, siteLeftSafe: true },
          });
          return;
        case 'requestRenewal':
        case 'renew':
          await client.call(
            command.kind === 'renew' ? renewPermitRoute : requestPermitRenewalRoute,
            { ...once, body: { validTo: command.validTo, conditionsConfirmed: true } },
          );
          return;
        case 'decide': {
          // The step has its own version: issue and authorise belong to the approval engine.
          const step = permit.openStep;
          if (step === null) return;
          await client.call(decideWorkflowStepRoute, {
            params: { projectId, stepId: step.stepId },
            body: command.body,
            ifMatch: step.rowVersion,
            idempotencyKey,
          });
        }
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: permitsKey(scope, projectId) }),
  });
}
