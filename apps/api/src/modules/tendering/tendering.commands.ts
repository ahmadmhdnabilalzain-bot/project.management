import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import {
  type CreateTenderRequest,
  createTenderRoute,
  type TenderResponse,
  tenderSchema,
} from './tendering.contract.js';
import type { Tender, TenderCaller } from './tendering.model.js';
import type { TenderService } from './tendering.service.js';

export interface TenderCommandRequest {
  readonly caller: TenderCaller;
  /** Names the acting company, so a stored answer never passes from one company to another. */
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export interface TenderCommandResult<Body> {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Body;
}

export function toTenderResponse(tender: Tender): TenderResponse {
  // `parse` strips anything the response schema does not name.
  return tenderSchema.parse({
    ...tender,
    issuedAt: tender.issuedAt?.toISOString() ?? null,
    clarificationDeadline: tender.clarificationDeadline?.toISOString() ?? null,
    bidDeadline: tender.bidDeadline?.toISOString() ?? null,
    createdAt: tender.createdAt.toISOString(),
    updatedAt: tender.updatedAt.toISOString(),
  });
}

/**
 * The idempotent shell of a keyed `POST` (conventions section 4). `authorise` is asked again before
 * a stored answer is replayed.
 */
export async function keyedPost<Body>(
  idempotency: Pick<IdempotencyService, 'execute'>,
  { caller, scope, headers }: TenderCommandRequest,
  request: {
    routeTemplate: string;
    pathParams: Record<string, string>;
    body: unknown;
    status: 200 | 201;
  },
  work: (tx: TenantTransaction) => Promise<{ body: Body; etag?: string }>,
  authorise: (tx: TenantTransaction) => Promise<unknown>,
): Promise<TenderCommandResult<Body>> {
  const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const { status, ...fingerprinted } = request;
  const { response, replayed } = await idempotency.execute(
    {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      key,
      scope,
      fingerprint: fingerprintRequest({ method: 'POST', ...fingerprinted }),
    },
    async (tx) => {
      const { body, etag } = await work(tx);
      return {
        status,
        headers: { 'content-type': 'application/json', ...(etag === undefined ? {} : { etag }) },
        body,
      };
    },
    async (tx) => {
      await authorise(tx);
    },
  );
  return {
    status: response.status,
    headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
    body: response.body as Body,
  };
}

/** The keyed writes of tender headers. */
export class TenderCommands {
  constructor(
    private readonly service: TenderService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  create(
    request: TenderCommandRequest,
    body: CreateTenderRequest,
  ): Promise<TenderCommandResult<TenderResponse>> {
    const { caller } = request;
    return keyedPost(
      this.idempotency,
      request,
      {
        routeTemplate: createTenderRoute.path,
        pathParams: { projectId: caller.projectId },
        body,
        status: 201,
      },
      async (tx) => {
        const tender = await this.service.create(tx, caller, body);
        return { body: toTenderResponse(tender), etag: formatRowVersionEtag(tender.rowVersion) };
      },
      (tx) => this.service.assertMayCreate(tx, caller, body.kind),
    );
  }
}
