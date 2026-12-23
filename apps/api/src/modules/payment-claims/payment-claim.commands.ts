/**
 * The two `POST` routes, at most once per key (conventions section 4), in one participant-scoped
 * transaction. A stored answer is a claim as the tracker shows it: never an amount.
 */
import {
  createPaymentClaimRoute,
  type CreatePaymentClaim,
  type PaymentClaimActionInput,
  type PaymentClaimDetail,
  takePaymentClaimStepRoute,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { ClaimCaller, ClaimDecisions } from './payment-claim.decisions.js';
import { claimForbidden } from './payment-claim.errors.js';
import type { PaymentClaimService } from './payment-claim.service.js';

export interface ClaimCommand {
  readonly caller: ClaimCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface ClaimCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

export class PaymentClaimCommands {
  constructor(
    private readonly claims: PaymentClaimService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<ClaimDecisions, 'may'>,
  ) {}

  create(command: ClaimCommand, body: CreatePaymentClaim): Promise<ClaimCommandResult> {
    this.assertStill(command, 'ipc:create');
    const route = { template: createPaymentClaimRoute.path, params: {}, body };
    return this.run(command, route, 201, (tx) => this.claims.create(tx, command.caller, body));
  }

  act(
    command: ClaimCommand,
    claimId: string,
    body: PaymentClaimActionInput,
  ): Promise<ClaimCommandResult> {
    this.assertStill(command, 'ipc:view');
    const route = { template: takePaymentClaimStepRoute.path, params: { claimId }, body };
    return this.run(command, route, 200, (tx) =>
      // Read inside: a replay carries the version the claim had before the step.
      this.claims.act(tx, command.caller, claimId, body, parseIfMatch(command.headers['if-match'])),
    );
  }

  /** Before the key is looked up, so a replay is refused to whoever lost the permission. */
  private assertStill({ caller }: ClaimCommand, permission: Permission): void {
    if (!this.decisions.may(caller, permission)) throw claimForbidden();
  }

  private run(
    { caller, scope, headers }: ClaimCommand,
    route: { template: string; params: Record<string, string>; body: unknown },
    status: number,
    work: (tx: TenantTransaction) => Promise<PaymentClaimDetail>,
  ): Promise<ClaimCommandResult> {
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
        routeTemplate: route.template,
        pathParams: { projectId: caller.projectId, ...route.params },
        body: route.body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      const claim = await work(tx);
      const location = servedPath(`/v1/projects/${caller.projectId}/payment-claims/${claim.id}`);
      return {
        status,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(claim.rowVersion),
          ...(status === 201 ? { location } : {}),
        },
        body: claim,
      };
    });
  }
}
