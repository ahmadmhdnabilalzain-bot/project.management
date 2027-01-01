/** The writes that carry an `Idempotency-Key`: each commits with its key. */
import {
  acknowledgeCorrespondenceRoute,
  closeCorrespondenceRoute,
  type CorrespondenceDetail,
  createCorrespondenceRoute,
  type CreateCorrespondenceRequest,
  sendCorrespondenceRoute,
  stateCorrespondenceEffectRoute,
  voidCorrespondenceRoute,
} from '@pm/contracts';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import { toCorrespondenceDetail } from './correspondence.mapper.js';
import type { CorrespondenceThread } from './correspondence.model.js';
import type {
  CorrespondenceCommand,
  CorrespondenceService,
  CorrespondenceTarget,
} from './correspondence.service.js';

export interface CorrespondenceAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: CorrespondenceDetail;
}

const ROUTE_OF: Readonly<Record<CorrespondenceCommand['action'], string>> = {
  send: sendCorrespondenceRoute.path,
  acknowledge: acknowledgeCorrespondenceRoute.path,
  stateEffect: stateCorrespondenceEffectRoute.path,
  close: closeCorrespondenceRoute.path,
  void: voidCorrespondenceRoute.path,
};

interface Keyed {
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
}

type Transaction = Parameters<CorrespondenceService['runIn']>[0];

export class CorrespondenceCommands {
  constructor(
    private readonly service: Pick<CorrespondenceService, 'createIn' | 'runIn' | 'assertMay'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async create(
    request: Keyed &
      Omit<CorrespondenceTarget, 'id'> & { readonly body: CreateCorrespondenceRequest },
  ): Promise<CorrespondenceAnswer> {
    const { caller, projectId, access, body } = request;
    return this.once(request, caller, {
      route: createCorrespondenceRoute.path,
      pathParams: { projectId },
      body,
      status: 201,
      access,
      work: (tx) => this.service.createIn(tx, caller, projectId, access, body),
    });
  }

  async run(
    request: Keyed & CorrespondenceTarget & { readonly ifMatch: string | undefined },
    command: CorrespondenceCommand,
  ): Promise<CorrespondenceAnswer> {
    const { caller, projectId, access, id } = request;
    return this.once(request, caller, {
      route: ROUTE_OF[command.action],
      pathParams: { projectId, correspondenceId: id },
      body: 'input' in command ? command.input : {},
      status: 200,
      access,
      work: (tx) => this.service.runIn(tx, request, parseIfMatch(request.ifMatch), command),
      // A key outlives no permission; the state and version checks stay with the work itself.
      stillAllowed: (tx) => this.service.assertMay(tx, request, command.action),
    });
  }

  private async once(
    { scope, keyHeader }: Keyed,
    caller: CorrespondenceTarget['caller'],
    write: {
      readonly route: string;
      readonly pathParams: Record<string, string>;
      readonly body: unknown;
      readonly status: number;
      readonly access: CorrespondenceTarget['access'];
      readonly work: (tx: Transaction) => Promise<CorrespondenceThread>;
      readonly stillAllowed?: (tx: Transaction) => Promise<unknown>;
    },
  ): Promise<CorrespondenceAnswer> {
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: write.route,
          pathParams: write.pathParams,
          body: write.body,
        }),
      },
      async (tx) => {
        const thread = await write.work(tx);
        const viewer = { access: write.access, now: this.clock.now() };
        return {
          status: write.status,
          headers: {
            etag: formatRowVersionEtag(thread.record.rowVersion),
            'content-type': 'application/json',
          },
          body: toCorrespondenceDetail(thread, viewer),
        };
      },
      async (tx) => {
        await write.stillAllowed?.(tx);
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as CorrespondenceDetail,
    };
  }
}
