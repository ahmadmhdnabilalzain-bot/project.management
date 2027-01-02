/**
 * `POST` of a risk, at most once per key (conventions section 4), in one participant-scoped
 * transaction. The stored answer is a risk as its company reads it: never a cost.
 */
import { createRiskRoute, type CreateRisk, type RiskDetail } from '@pm/contracts';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { RiskCaller, RiskDecisions } from './risk.decisions.js';
import { riskForbidden } from './risk.errors.js';
import type { RiskService } from './risk.service.js';

export interface RiskCommand {
  readonly caller: RiskCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export class RiskCommands {
  constructor(
    private readonly risks: RiskService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<RiskDecisions, 'may'>,
  ) {}

  create(
    { caller, scope, headers }: RiskCommand,
    body: CreateRisk,
  ): Promise<{ readonly response: StoredResponse; readonly replayed: boolean }> {
    // Before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.decisions.may(caller, 'risk:create')) throw riskForbidden();
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const request = {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      projectId: caller.projectId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: createRiskRoute.path,
        pathParams: { projectId: caller.projectId },
        body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      const created: RiskDetail = await this.risks.create(tx, caller, body);
      return {
        status: 201,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(created.rowVersion),
          location: servedPath(`/v1/projects/${caller.projectId}/risks/${created.id}`),
        },
        body: created,
      };
    });
  }
}
