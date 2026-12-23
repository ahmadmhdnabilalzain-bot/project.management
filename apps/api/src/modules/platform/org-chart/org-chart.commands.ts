import {
  createHolderRoute,
  type CreateHolder,
  createPositionRoute,
  type CreatePosition,
  type OrgChartWriteResult,
} from '@pm/contracts';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../../platform/idempotency/index.js';
import type { ChartViewer, OrgChartService } from './org-chart.service.js';

export interface ChartCommandRequest {
  readonly viewer: ChartViewer;
  /** Names the acting company, so a stored answer never passes from one company to another. */
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export interface ChartCommandResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: OrgChartWriteResult;
}

const created = (record: OrgChartWriteResult): StoredResponse => ({
  status: 201,
  headers: {
    'content-type': 'application/json',
    etag: formatRowVersionEtag(record.rowVersion),
  },
  body: record,
});

/** The idempotent shell of the two writes that create something (conventions section 4). */
export class OrgChartCommands {
  constructor(
    private readonly service: OrgChartService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  createSeat(request: ChartCommandRequest, body: CreatePosition): Promise<ChartCommandResult> {
    return this.once(
      request,
      { template: createPositionRoute.path, params: {}, body },
      async (tx) => created(await this.service.createSeat(tx, request.viewer, body)),
      async (tx) => {
        await this.service.assertMayEditCompany(tx, request.viewer, body.participantId);
      },
    );
  }

  addHolder(
    request: ChartCommandRequest,
    positionId: string,
    body: CreateHolder,
  ): Promise<ChartCommandResult> {
    return this.once(
      request,
      { template: createHolderRoute.path, params: { positionId }, body },
      async (tx) => created(await this.service.addHolder(tx, request.viewer, positionId, body)),
      (tx) => this.service.assertMayEditSeat(tx, request.viewer, positionId),
    );
  }

  private async once(
    { viewer, scope, headers }: ChartCommandRequest,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<StoredResponse>,
    mayStill: (tx: TenantTransaction) => Promise<void>,
  ): Promise<ChartCommandResult> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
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
      mayStill,
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as OrgChartWriteResult,
    };
  }
}
