import {
  acceptPermitRoute,
  acknowledgeConflictRoute,
  closePermitRoute,
  decideWorkflowStepRoute,
  liftPermitSuspensionRoute,
  renewPermitRoute,
  requestPermitRenewalRoute,
  submitPermitRoute,
  suspendPermitRoute,
  type PermitDetail,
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
  | { readonly kind: 'decide'; readonly body: StepDecisionBody };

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
      switch (command.kind) {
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
