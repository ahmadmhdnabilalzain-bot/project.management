import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { CreateSubmittalRequest, SubmittalResponse } from './submittal.contract.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';
import { toSubmittalResponse } from './submittal.mapper.js';
import type { SubmittalAccess, SubmittalCaller } from './submittal.model.js';

const ROUTE_TEMPLATE = '/v1/projects/{projectId}/submittals';

export interface CreatedSubmittal {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: SubmittalResponse;
}

/** `POST` create: the draft and its idempotency key commit together. */
export class SubmittalCommands {
  constructor(
    private readonly drafts: Pick<SubmittalDraftService, 'createIn'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async create(request: {
    readonly caller: SubmittalCaller;
    readonly projectId: string;
    readonly access: SubmittalAccess;
    readonly keyHeader: string | undefined;
    readonly body: CreateSubmittalRequest;
  }): Promise<CreatedSubmittal> {
    const { caller, projectId, access, body } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: ROUTE_TEMPLATE,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => {
        const created = await this.drafts.createIn(tx, caller, projectId, access, body);
        return {
          status: 201,
          headers: {
            location: `/api${ROUTE_TEMPLATE.replace('{projectId}', projectId)}/${created.id}`,
            etag: formatRowVersionEtag(created.rowVersion),
            'content-type': 'application/json',
          },
          body: toSubmittalResponse(created),
        };
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as SubmittalResponse,
    };
  }
}
