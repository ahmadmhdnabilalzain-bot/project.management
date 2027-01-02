import { checkedDraft } from './precheck/checked-draft.js';
import type { PrecheckService } from './precheck/precheck.service.js';
import {
  createSubmittalRoute,
  type CreateSubmittalRequest,
  recallSubmittalRoute,
  startSubmittalRevisionRoute,
  submitSubmittalRoute,
  type SubmittalDetail,
  withdrawSubmittalRoute,
} from '@pm/contracts';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotentRequest,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../platform/idempotency/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';
import type { LifecycleCommand, SubmittalLifecycleService } from './submittal-lifecycle.service.js';
import { CopyNotReadyError } from './submittal-submit.checks.js';
import type { SubmittalSubmitService } from './submittal-submit.service.js';
import { toSubmittalDetail } from './submittal.mapper.js';
import type { Submittal, SubmittalAccess, SubmittalCaller } from './submittal.model.js';

const ROUTE_TEMPLATE = createSubmittalRoute.path;

export interface CreatedSubmittal {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: SubmittalDetail;
}

/** Asks again for copies that are still queued, as the company whose files they are. */
export interface CopyRequests {
  askAgain(scope: RequestScope, attachmentIds: readonly string[]): Promise<void>;
}

export interface CommandRequest {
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
    private readonly idempotency: Pick<IdempotencyService, 'execute' | 'replay'>,
    private readonly sending: Pick<SubmittalSubmitService, 'submitIn' | 'assertMaySubmit'>,
    private readonly lifecycle: Pick<
      SubmittalLifecycleService,
      'assertMay' | 'recallIn' | 'withdrawIn' | 'startRevisionIn'
    >,
    private readonly copies: CopyRequests,
    private readonly checks: Pick<PrecheckService, 'forSubmit'>,
  ) {}

  /** `POST` submit: the number, the chain, the grants and the idempotency key commit together. */
  async submit(request: CommandRequest): Promise<CreatedSubmittal> {
    const { caller, projectId, access, submittalId } = request;
    // Before the submit's own transaction, so that what is found is kept when it is refused.
    // A repeated request is answered from its key: after a recall the record is a draft again, and
    // checking it anew would speak of a submit that already happened.
    const repeated = await this.idempotency.replay(
      this.idempotent(request, submitSubmittalRoute.path),
    );
    const checked = repeated === null ? await this.checks.forSubmit(request) : checkedDraft(null);
    try {
      return await this.run(
        request,
        submitSubmittalRoute.path,
        200,
        (tx, actor, expectedRowVersion) =>
          this.sending.submitIn(tx, caller, actor, projectId, access, {
            id: submittalId,
            expectedRowVersion,
            checked,
          }),
        (tx) => this.sending.assertMaySubmit(tx, projectId, access, submittalId),
      );
    } catch (error) {
      // The refused submit rolled back, so the copies are asked for again in their own change.
      if (error instanceof CopyNotReadyError) {
        await this.copies.askAgain(request.scope, error.attachmentIds);
      }
      throw error;
    }
  }

  recall(request: CommandRequest): Promise<CreatedSubmittal> {
    return this.lifecycleCommand(request, 'recall', recallSubmittalRoute.path, 200);
  }

  withdraw(request: CommandRequest): Promise<CreatedSubmittal> {
    return this.lifecycleCommand(request, 'withdraw', withdrawSubmittalRoute.path, 200);
  }

  startRevision(request: CommandRequest): Promise<CreatedSubmittal> {
    const route = startSubmittalRevisionRoute.path;
    return this.lifecycleCommand(request, 'startRevision', route, 201);
  }

  private lifecycleCommand(
    request: CommandRequest,
    command: LifecycleCommand,
    routeTemplate: string,
    status: number,
  ): Promise<CreatedSubmittal> {
    const { caller, projectId, access, submittalId: id } = request;
    const target = { caller, projectId, access, id };
    return this.run(
      request,
      routeTemplate,
      status,
      (tx, actor, expectedRowVersion) =>
        this.lifecycle[`${command}In`](tx, { ...target, actor, expectedRowVersion }),
      (tx) => this.lifecycle.assertMay(tx, command, target),
    );
  }

  /** The key of one command on a submittal, and what it was sent with. */
  private idempotent(request: CommandRequest, routeTemplate: string): IdempotentRequest {
    const { caller, scope, projectId, submittalId } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    return {
      tenantId: caller.tenantId,
      userId: caller.userId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate,
        pathParams: { projectId, submittalId },
        body: {},
      }),
    };
  }

  /** One command on a submittal: it and its idempotency key commit together. */
  private async run(
    request: CommandRequest,
    routeTemplate: string,
    status: number,
    work: (
      tx: TenantTransaction,
      actor: ActorContext,
      expectedRowVersion: number,
    ) => Promise<Submittal>,
    assertStillAllowed: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<CreatedSubmittal> {
    const { caller, scope, access } = request;
    const { partyOrgId, participantId } = scope;
    if (partyOrgId === undefined || participantId === undefined) {
      throw new Error('The request scope names no seat on the project.');
    }
    const actor = { userId: caller.userId, organisationId: partyOrgId, participantId };
    const { response, replayed } = await this.idempotency.execute(
      this.idempotent(request, routeTemplate),
      async (tx) => {
        const changed = await work(tx, actor, parseIfMatch(request.ifMatch));
        return {
          status,
          headers: {
            etag: formatRowVersionEtag(changed.rowVersion),
            'content-type': 'application/json',
          },
          body: toSubmittalDetail(changed, { caller, access }),
        };
      },
      // A key outlives no permission; the state and version checks stay with the work itself.
      async (tx) => {
        await assertStillAllowed(tx);
      },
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
