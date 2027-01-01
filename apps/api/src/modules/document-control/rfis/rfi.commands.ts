/** The writes that carry an `Idempotency-Key`: each commits with its key. */
import {
  answerRfiRoute,
  closeRfiRoute,
  createRfiRoute,
  type CreateRfiRequest,
  issueRfiRoute,
  redirectRfiRoute,
  reopenRfiRoute,
  replyRfiRoute,
  requestRfiClarificationRoute,
  type RfiDetail,
  voidRfiRoute,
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
import { toRfiDetail } from './rfi.mapper.js';
import type { RfiCommand, RfiService, RfiTarget, RfiWithEntries } from './rfi.service.js';

export interface RfiAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: RfiDetail;
}

const ROUTE_OF: Readonly<Record<RfiCommand['action'], string>> = {
  issue: issueRfiRoute.path,
  requestClarification: requestRfiClarificationRoute.path,
  reply: replyRfiRoute.path,
  answer: answerRfiRoute.path,
  close: closeRfiRoute.path,
  void: voidRfiRoute.path,
  reopen: reopenRfiRoute.path,
  redirect: redirectRfiRoute.path,
};

interface Keyed {
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
}

export class RfiCommands {
  constructor(
    private readonly rfis: Pick<RfiService, 'createIn' | 'runIn' | 'assertMay'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async create(
    request: Keyed & Omit<RfiTarget, 'id'> & { readonly body: CreateRfiRequest },
  ): Promise<RfiAnswer> {
    const { caller, projectId, access, body } = request;
    return this.once(request, caller, {
      route: createRfiRoute.path,
      pathParams: { projectId },
      body,
      status: 201,
      access,
      work: (tx) => this.rfis.createIn(tx, caller, projectId, access, body),
    });
  }

  async run(
    request: Keyed & RfiTarget & { readonly ifMatch: string | undefined },
    command: RfiCommand,
  ): Promise<RfiAnswer> {
    const { caller, projectId, access, id } = request;
    return this.once(request, caller, {
      route: ROUTE_OF[command.action],
      pathParams: { projectId, rfiId: id },
      body: 'input' in command ? command.input : {},
      status: 200,
      access,
      work: (tx) => this.rfis.runIn(tx, request, parseIfMatch(request.ifMatch), command),
      // A key outlives no permission; the state and version checks stay with the work itself.
      stillAllowed: (tx) => this.rfis.assertMay(tx, request, command.action),
    });
  }

  private async once(
    { scope, keyHeader }: Keyed,
    caller: RfiTarget['caller'],
    write: {
      readonly route: string;
      readonly pathParams: Record<string, string>;
      readonly body: unknown;
      readonly status: number;
      readonly access: RfiTarget['access'];
      readonly work: (tx: Parameters<RfiService['runIn']>[0]) => Promise<RfiWithEntries>;
      readonly stillAllowed?: (tx: Parameters<RfiService['runIn']>[0]) => Promise<unknown>;
    },
  ): Promise<RfiAnswer> {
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
        const { rfi, entries, answerFilesRecordId } = await write.work(tx);
        const viewer = { access: write.access, now: this.clock.now() };
        return {
          status: write.status,
          headers: {
            etag: formatRowVersionEtag(rfi.rowVersion),
            'content-type': 'application/json',
          },
          body: toRfiDetail(rfi, entries, viewer, answerFilesRecordId ?? null),
        };
      },
      async (tx) => {
        await write.stillAllowed?.(tx);
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as RfiDetail,
    };
  }
}
