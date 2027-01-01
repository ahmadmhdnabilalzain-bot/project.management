/** The writes that carry an `Idempotency-Key`: each commits with its key. */
import { HttpStatus } from '@nestjs/common';
import {
  createDecisionFileRoute,
  createDecisionLinkRoute,
  createDecisionOptionRoute,
  createDecisionRoute,
  type CreateDecisionRequest,
  type DecisionDetail,
} from '@pm/contracts';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../platform/idempotency/index.js';
import { toDecisionDetail } from './decision.mapper.js';
import type {
  DecisionScope,
  DecisionService,
  DecisionTarget,
  DecisionWithParts,
} from './decision.service.js';

export interface DecisionAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: DecisionDetail;
}

interface Keyed {
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
}

/** The part a request adds: its route, what it was given, and how it is added. */
export interface DecisionPart {
  readonly part: 'option' | 'link' | 'file';
  readonly body: unknown;
  readonly work: (tx: TenantTransaction) => Promise<DecisionWithParts>;
}

const ROUTE_OF: Readonly<Record<DecisionPart['part'], string>> = {
  option: createDecisionOptionRoute.path,
  link: createDecisionLinkRoute.path,
  file: createDecisionFileRoute.path,
};

interface Write {
  readonly route: string;
  readonly pathParams: Record<string, string>;
  readonly body: unknown;
  readonly access: DecisionScope['access'];
  readonly work: (tx: TenantTransaction) => Promise<DecisionWithParts>;
  readonly stillAllowed?: (tx: TenantTransaction) => Promise<unknown>;
  /** 201 unless the write changes what already exists. */
  readonly status?: number;
}

/** A step after the draft. Its precondition is part of what the key stands for. */
export interface DecisionStep {
  readonly route: string;
  readonly body: unknown;
  readonly status: number;
  readonly work: (tx: TenantTransaction) => Promise<DecisionWithParts>;
}

export class DecisionCommands {
  constructor(
    private readonly decisions: Pick<DecisionService, 'createIn' | 'assertMayEdit' | 'visible'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async create(
    request: Keyed & DecisionScope & { readonly body: CreateDecisionRequest },
  ): Promise<DecisionAnswer> {
    const { projectId, access, body } = request;
    return this.once(request, request.caller, {
      route: createDecisionRoute.path,
      pathParams: { projectId },
      body,
      access,
      work: (tx) => this.decisions.createIn(tx, request, body),
    });
  }

  async add(request: Keyed & DecisionTarget, added: DecisionPart): Promise<DecisionAnswer> {
    const { projectId, access, id } = request;
    return this.once(request, request.caller, {
      route: ROUTE_OF[added.part],
      pathParams: { projectId, decisionId: id },
      body: added.body,
      access,
      work: added.work,
      // A key outlives no permission; the state check stays with the work itself.
      stillAllowed: (tx) => this.decisions.assertMayEdit(tx, request),
    });
  }

  async step(request: Keyed & DecisionTarget, taken: DecisionStep): Promise<DecisionAnswer> {
    const { projectId, access, id } = request;
    return this.once(request, request.caller, {
      route: taken.route,
      pathParams: { projectId, decisionId: id },
      body: taken.body,
      access,
      work: taken.work,
      status: taken.status,
      // A replay shows the record only to somebody who still sees it.
      stillAllowed: (tx) => this.decisions.visible(tx, projectId, access, id),
    });
  }

  private async once(
    { scope, keyHeader }: Keyed,
    caller: DecisionScope['caller'],
    write: Write,
  ): Promise<DecisionAnswer> {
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
        const result = await write.work(tx);
        const viewer = { access: write.access, calendar: result.calendar, now: this.clock.now() };
        return {
          status: write.status ?? HttpStatus.CREATED,
          headers: {
            etag: formatRowVersionEtag(result.decision.rowVersion),
            'content-type': 'application/json',
          },
          body: toDecisionDetail(result, viewer),
        };
      },
      async (tx) => {
        await write.stillAllowed?.(tx);
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as DecisionDetail,
    };
  }
}
