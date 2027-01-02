import type { RouteContract } from '@pm/contracts';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  type IdempotentRequest,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { CommandRequest, CommandResult } from './progress.commands.js';

interface PlanCommand {
  readonly route: Pick<RouteContract, 'path'>;
  readonly params: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly status: 200 | 201;
}

function idempotentRequest(request: CommandRequest, command: PlanCommand): IdempotentRequest {
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  return {
    tenantId: request.caller.tenantId,
    userId: request.caller.userId,
    projectId: request.projectId,
    key,
    fingerprint: fingerprintRequest({
      method: 'POST',
      routeTemplate: command.route.path,
      pathParams: { projectId: request.projectId, ...command.params },
      body: command.body,
    }),
  };
}

/**
 * The stored answer of a command already run, for one whose work starts before its transaction: a
 * replay must not depend on what that work would find today.
 */
export async function replayPlanCommand(
  idempotency: Pick<IdempotencyService, 'replay'>,
  request: CommandRequest,
  command: PlanCommand,
): Promise<CommandResult | null> {
  const response = await idempotency.replay(idempotentRequest(request, command));
  return response === null ? null : { response, replayed: true };
}

/**
 * The idempotent shell of the plan's `POST` commands (conventions section 4): key, fingerprint,
 * replay, and one project-scoped transaction around the service call.
 */
export function runPlanCommand(
  idempotency: Pick<IdempotencyService, 'execute'>,
  request: CommandRequest,
  command: PlanCommand,
  work: (tx: TenantTransaction) => Promise<{ readonly rowVersion: number }>,
): Promise<CommandResult> {
  return idempotency.execute(idempotentRequest(request, command), async (tx) => {
    const body = await work(tx);
    return {
      status: command.status,
      headers: {
        'content-type': 'application/json',
        etag: formatRowVersionEtag(body.rowVersion),
      },
      body,
    };
  });
}
