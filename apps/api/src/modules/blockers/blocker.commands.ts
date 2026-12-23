import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import {
  acknowledgeBlockerRoute,
  type BlockerResponse,
  blockerSchema,
  cancelBlockerRoute,
  confirmBlockerRoute,
  escalateBlockerRoute,
  type RaiseBlockerRequest,
  raiseBlockerRoute,
  reassignBlockerRoute,
  redateBlockerRoute,
  reopenBlockerRoute,
  resolveBlockerRoute,
  type StepBody,
} from './blocker.contract.js';
import type { BlockerStep } from './blocker.lifecycle.rules.js';
import type { BlockerLifecycleService } from './blocker.lifecycle.service.js';
import type { Blocker, BlockerViewer, RaisedBlocker } from './blocker.model.js';
import type { BlockerService } from './blocker.service.js';

const HTTP_OK = 200;
const HTTP_CREATED = 201;

const STEP_ROUTES = {
  acknowledge: acknowledgeBlockerRoute,
  resolve: resolveBlockerRoute,
  confirm: confirmBlockerRoute,
  reopen: reopenBlockerRoute,
  escalate: escalateBlockerRoute,
  redate: redateBlockerRoute,
  cancel: cancelBlockerRoute,
  reassign: reassignBlockerRoute,
} as const satisfies Record<BlockerStep, { readonly path: string }>;

/** Who calls, for which project, in which database scope, with which headers. */
export interface BlockerCommandRequest {
  readonly viewer: BlockerViewer;
  /** Names the acting company, so a stored answer never passes from one company to another. */
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  /** One transaction in `scope`, for a write that carries no key. */
  readonly transaction: <T>(work: (tx: TenantTransaction) => Promise<T>) => Promise<T>;
}

export interface BlockerCommandResult<T> {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: T;
}

export function toResponse(blocker: Blocker): BlockerResponse {
  // `parse` strips anything the response schema does not name.
  return blockerSchema.parse({
    ...blocker,
    createdAt: blocker.createdAt.toISOString(),
    acknowledgedAt: blocker.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: blocker.resolvedAt?.toISOString() ?? null,
    closedAt: blocker.closedAt?.toISOString() ?? null,
    updatedAt: blocker.updatedAt.toISOString(),
  });
}

const raisedResponse = (raised: RaisedBlocker): StoredResponse => ({
  status: raised.created ? HTTP_CREATED : HTTP_OK,
  headers: {
    'content-type': 'application/json',
    ...(raised.created ? {} : { 'idempotent-replayed': 'true' }),
  },
  body: raised,
});

/**
 * The idempotent shell of the writes (conventions section 4): key, fingerprint, replay, and one
 * scoped transaction around the service call.
 */
export class BlockerCommands {
  constructor(
    private readonly service: BlockerService,
    private readonly lifecycle: BlockerLifecycleService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  /**
   * The header is optional here only: a raise made offline carries `clientId`, which makes a
   * repeat safe without it.
   */
  async raise(
    request: BlockerCommandRequest,
    body: RaiseBlockerRequest,
  ): Promise<BlockerCommandResult<RaisedBlocker>> {
    const { viewer } = request;
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'optional');
    const work = async (tx: TenantTransaction): Promise<StoredResponse> =>
      raisedResponse(await this.service.raise(tx, viewer, body));
    if (key === undefined) {
      return (await request.transaction(work)) as BlockerCommandResult<RaisedBlocker>;
    }
    return this.once(
      request,
      key,
      { template: raiseBlockerRoute.path, params: {}, body },
      work,
      (tx) => this.service.assertMayRaise(tx, viewer),
    );
  }

  step(
    request: BlockerCommandRequest,
    step: BlockerStep,
    blockerId: string,
    body: StepBody,
  ): Promise<BlockerCommandResult<BlockerResponse>> {
    const { viewer, headers } = request;
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    return this.once(
      request,
      key,
      { template: STEP_ROUTES[step].path, params: { blockerId }, body },
      async (tx) => {
        const blocker = await this.lifecycle.apply(tx, viewer, step, {
          ...body,
          blockerId,
          // Read inside the work: a replay returns the stored answer and re-checks no version.
          expectedRowVersion: parseIfMatch(headers['if-match']),
        });
        return {
          status: HTTP_OK,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(blocker.rowVersion),
          },
          body: toResponse(blocker),
        };
      },
      (tx) => this.lifecycle.assertMay(tx, viewer, step, blockerId),
    );
  }

  private async once<T>(
    { viewer, scope }: BlockerCommandRequest,
    key: string,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<StoredResponse>,
    authorise: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<BlockerCommandResult<T>> {
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: viewer.principal.tenantId,
        userId: viewer.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: route.template,
          pathParams: { projectId: viewer.projectId, ...route.params },
          body: route.body,
        }),
      },
      work,
      authorise,
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as T,
    };
  }
}
