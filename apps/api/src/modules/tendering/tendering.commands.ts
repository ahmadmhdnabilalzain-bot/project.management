import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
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

export interface TenderCommandResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: TenderResponse;
}

export function toTenderResponse(tender: Tender): TenderResponse {
  // `parse` strips anything the response schema does not name.
  return tenderSchema.parse({
    ...tender,
    clarificationDeadline: tender.clarificationDeadline?.toISOString() ?? null,
    bidDeadline: tender.bidDeadline?.toISOString() ?? null,
    createdAt: tender.createdAt.toISOString(),
    updatedAt: tender.updatedAt.toISOString(),
  });
}

/** The idempotent shell of the keyed write (conventions section 4). */
export class TenderCommands {
  constructor(
    private readonly service: TenderService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async create(
    { caller, scope, headers }: TenderCommandRequest,
    body: CreateTenderRequest,
  ): Promise<TenderCommandResult> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createTenderRoute.path,
          pathParams: { projectId: caller.projectId },
          body,
        }),
      },
      async (tx) => {
        const tender = await this.service.create(tx, caller, body);
        return {
          status: 201,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(tender.rowVersion),
          },
          body: toTenderResponse(tender),
        };
      },
      (tx) => this.service.assertMayCreate(tx, caller, body.kind),
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as TenderResponse,
    };
  }
}
