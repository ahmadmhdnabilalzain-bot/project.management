import {
  createSubmittalRoute,
  type CreateSubmittalRequest,
  submitSubmittalRoute,
  type SubmittalDetail,
} from '@pm/contracts';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';
import type { SubmittalSubmitService } from './submittal-submit.service.js';
import { toSubmittalDetail } from './submittal.mapper.js';
import type { SubmittalAccess, SubmittalCaller } from './submittal.model.js';

const ROUTE_TEMPLATE = createSubmittalRoute.path;

export interface CreatedSubmittal {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: SubmittalDetail;
}

export interface SubmitRequest {
  readonly caller: SubmittalCaller;
  /** The scope of the request, with the seat the caller acts from. */
  readonly scope: RequestScope;
  readonly projectId: string;
  readonly submittalId: string;
  readonly access: SubmittalAccess;
  readonly keyHeader: string | undefined;
  readonly ifMatch: string | undefined;
}

/** `POST` create: the draft and its idempotency key commit together. */
export class SubmittalCommands {
  constructor(
    private readonly drafts: Pick<SubmittalDraftService, 'createIn'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly sending: Pick<SubmittalSubmitService, 'submitIn' | 'assertMaySubmit'>,
  ) {}

  /** `POST` submit: the number, the chain, the grants and the idempotency key commit together. */
  async submit(request: SubmitRequest): Promise<CreatedSubmittal> {
    const { caller, scope, projectId, access, submittalId } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    const { partyOrgId, participantId } = scope;
    if (partyOrgId === undefined || participantId === undefined) {
      throw new Error('The request scope names no seat on the project.');
    }
    const actor = { userId: caller.userId, organisationId: partyOrgId, participantId };
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: submitSubmittalRoute.path,
          pathParams: { projectId, submittalId },
          body: {},
        }),
      },
      async (tx) => {
        const sent = await this.sending.submitIn(tx, caller, actor, projectId, access, {
          id: submittalId,
          expectedRowVersion: parseIfMatch(request.ifMatch),
        });
        return {
          status: 200,
          headers: {
            etag: formatRowVersionEtag(sent.rowVersion),
            'content-type': 'application/json',
          },
          body: toSubmittalDetail(sent, { caller, access }),
        };
      },
      // A key outlives no permission; the state and version checks stay with the work itself.
      (tx) => this.sending.assertMaySubmit(tx, projectId, access, submittalId),
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as SubmittalDetail,
    };
  }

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
          body: toSubmittalDetail(created, { caller, access }),
        };
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as SubmittalDetail,
    };
  }
}
