import {
  addAuthorityAttendeeRoute,
  type AuthorityAction,
  type AuthorityActionReopen,
  authorityActionReopenSchema,
  type AuthorityAttendeeInput,
  authorityAttendeeInputSchema,
  type AuthorityVisitCancel,
  authorityVisitCancelSchema,
  type AuthorityVisitCreate,
  authorityVisitCreateSchema,
  type AuthorityVisitDetail,
  type AuthorityVisitList,
  type AuthorityVisitResultRequest,
  authorityVisitResultSchema,
  type AuthorityVisitSchedule,
  authorityVisitScheduleSchema,
  type AuthorityVisitTakeOver,
  authorityVisitTakeOverSchema,
  cancelAuthorityVisitRoute,
  closeAuthorityActionRoute,
  createAuthorityVisitRoute,
  getAuthorityVisitRoute,
  holdAuthorityVisitRoute,
  type ListAuthorityVisitsQuery,
  listAuthorityVisitsQuerySchema,
  listAuthorityVisitsRoute,
  markAuthorityActionDoneRoute,
  recordAuthorityVisitResultRoute,
  reopenAuthorityActionRoute,
  requestAuthorityReinspectionRoute,
  scheduleAuthorityVisitRoute,
  takeOverAuthorityVisitRoute,
} from '@pm/contracts';
import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { listScope } from '../../../platform/http/cursor/instant-position.js';
import { type CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyService } from '../../../platform/idempotency/index.js';
import { runIdempotentPost } from '../idempotent-post.js';
import { type Caller, registerRoute } from '../register/authority.access.js';
import { forbidden } from '../register/authority.errors.js';
import { AuthorityActionService, type ActionChange } from './inspection-action.service.js';
import { AuthorityResultService } from './inspection-result.service.js';
import { AuthorityTakeOverService } from './inspection-takeover.service.js';
import { AuthorityVisitService } from './inspection-visit.service.js';
import { mayRequest } from './inspection.access.js';
import { AuthorityVisitReads } from './inspection.read.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Newest first by the number of the visit. */
const CURSOR: CursorList<{ seq: number }> = {
  name: 'authority-inspections',
  sort: '-seq',
  position: z.strictObject({ seq: z.number().int() }),
};

const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header.join(',') : header;
};

interface Identified {
  readonly caller: Caller;
  readonly scope: NonNullable<ReturnType<typeof getRequestScope>>;
}

interface Post {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly identified: Identified;
  readonly routeTemplate: string;
  readonly pathParams: Record<string, string>;
  readonly body: unknown;
  readonly status: 200 | 201;
}

/**
 * Identify the caller, open the scope, call the service. Every guard lets in whoever may read
 * visits; which company and seat may write depends on the visit, so the services say.
 */
@Controller()
export class AuthorityInspectionController {
  constructor(
    @Inject(AuthorityVisitService) private readonly visits: AuthorityVisitService,
    @Inject(AuthorityResultService) private readonly results: AuthorityResultService,
    @Inject(AuthorityActionService) private readonly actions: AuthorityActionService,
    @Inject(AuthorityVisitReads) private readonly reads: AuthorityVisitReads,
    @Inject(AuthorityTakeOverService) private readonly takeOvers: AuthorityTakeOverService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listAuthorityVisitsRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listAuthorityVisitsQuerySchema)) query: ListAuthorityVisitsQuery,
  ): Promise<AuthorityVisitList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const { cursor, ...filter } = query;
    const bound = listScope(caller.principal.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor).seq;
    const page = await this.database.withScope(scope, (tx) =>
      this.reads.list(tx, caller, filter, after),
    );
    return {
      items: page.items,
      mayCreate: mayRequest(caller),
      nextCursor:
        page.next === null ? null : this.cursors.encode(CURSOR, bound, { seq: page.next }),
    };
  }

  @Route(getAuthorityVisitRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<AuthorityVisitDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, inspectionId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createAuthorityVisitRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(authorityVisitCreateSchema)) body: AuthorityVisitCreate,
  ): Promise<AuthorityVisitDetail> {
    const identified = this.callerOf(request, projectId);
    const { caller } = identified;
    return this.post(
      {
        request,
        reply,
        identified,
        routeTemplate: createAuthorityVisitRoute.path,
        pathParams: { projectId },
        body,
        status: 201,
      },
      () => {
        this.visits.assertMayRequest(caller);
      },
      async (tx) => this.reads.detail(tx, caller, await this.visits.create(tx, caller, body)),
    );
  }

  @Route(requestAuthorityReinspectionRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  reinspect(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<AuthorityVisitDetail> {
    const identified = this.callerOf(request, projectId);
    const { caller } = identified;
    return this.post(
      {
        request,
        reply,
        identified,
        routeTemplate: requestAuthorityReinspectionRoute.path,
        pathParams: { projectId, inspectionId },
        body: {},
        status: 201,
      },
      () => {
        this.visits.assertMayRequest(caller);
      },
      async (tx) =>
        this.reads.detail(tx, caller, await this.visits.reinspect(tx, caller, inspectionId)),
    );
  }

  @Route(takeOverAuthorityVisitRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  takeOver(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(authorityVisitTakeOverSchema)) body: AuthorityVisitTakeOver,
  ): Promise<AuthorityVisitDetail> {
    const identified = this.callerOf(request, projectId);
    const { caller } = identified;
    return this.post(
      {
        request,
        reply,
        identified,
        routeTemplate: takeOverAuthorityVisitRoute.path,
        pathParams: { projectId, inspectionId },
        body,
        status: 200,
      },
      () => {
        this.takeOvers.assertMayAsk(caller);
      },
      async (tx) => {
        const change = { visitId: inspectionId, orgId: body.orgId, actor: actorOf(identified) };
        await this.takeOvers.takeOver(tx, caller, change);
        return this.reads.detail(tx, caller, inspectionId);
      },
    );
  }

  @Route(scheduleAuthorityVisitRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  schedule(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(authorityVisitScheduleSchema)) body: AuthorityVisitSchedule,
  ): Promise<AuthorityVisitDetail> {
    return this.change(request, reply, { projectId, inspectionId }, (tx, caller, change) =>
      this.visits.schedule(tx, caller, change, body),
    );
  }

  @Route(holdAuthorityVisitRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  hold(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<AuthorityVisitDetail> {
    return this.change(request, reply, { projectId, inspectionId }, (tx, caller, change) =>
      this.visits.hold(tx, caller, change),
    );
  }

  @Route(cancelAuthorityVisitRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(authorityVisitCancelSchema)) body: AuthorityVisitCancel,
  ): Promise<AuthorityVisitDetail> {
    return this.change(request, reply, { projectId, inspectionId }, (tx, caller, change) =>
      this.visits.cancel(tx, caller, change, body.reason),
    );
  }

  @Route(recordAuthorityVisitResultRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  recordResult(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(authorityVisitResultSchema)) body: AuthorityVisitResultRequest,
  ): Promise<AuthorityVisitDetail> {
    const identified = this.callerOf(request, projectId);
    const { caller, scope } = identified;
    const change = {
      id: inspectionId,
      expectedRowVersion: parseIfMatch(request.headers['if-match']),
      actor: actorOf(identified),
    };
    return this.post(
      {
        request,
        reply,
        identified: { caller, scope },
        routeTemplate: recordAuthorityVisitResultRoute.path,
        pathParams: { projectId, inspectionId },
        body: { ...body, expectedRowVersion: change.expectedRowVersion },
        status: 200,
      },
      // Which company hosts the visit is read under the lock, by the command itself.
      () => undefined,
      async (tx) => {
        await this.results.record(tx, caller, change, body);
        return this.reads.detail(tx, caller, inspectionId);
      },
    );
  }

  @Route(addAuthorityAttendeeRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  addAttendee(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(authorityAttendeeInputSchema)) body: AuthorityAttendeeInput,
  ): Promise<AuthorityVisitDetail> {
    const identified = this.callerOf(request, projectId);
    const { caller } = identified;
    return this.post(
      {
        request,
        reply,
        identified,
        routeTemplate: addAuthorityAttendeeRoute.path,
        pathParams: { projectId, inspectionId },
        body,
        status: 201,
      },
      () => undefined,
      async (tx) => {
        await this.visits.addAttendee(tx, caller, inspectionId, body);
        return this.reads.detail(tx, caller, inspectionId);
      },
    );
  }

  @Route(markAuthorityActionDoneRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  done(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<AuthorityAction> {
    return this.answerAction(request, reply, { projectId, actionId }, (tx, caller, change) =>
      this.actions.done(tx, caller, change),
    );
  }

  @Route(closeAuthorityActionRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<AuthorityAction> {
    return this.answerAction(request, reply, { projectId, actionId }, (tx, caller, change) =>
      this.actions.close(tx, caller, change),
    );
  }

  @Route(reopenAuthorityActionRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  reopen(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
    @Body(new ZodValidationPipe(authorityActionReopenSchema)) body: AuthorityActionReopen,
  ): Promise<AuthorityAction> {
    return this.answerAction(request, reply, { projectId, actionId }, (tx, caller, change) =>
      this.actions.reopen(tx, caller, change, body.reason),
    );
  }

  /** A change to an existing visit under `If-Match`, answered with the visit. */
  private async change(
    request: FastifyRequest,
    reply: FastifyReply,
    ids: { readonly projectId: string; readonly inspectionId: string },
    work: (
      tx: TenantTransaction,
      caller: Caller,
      change: { id: string; expectedRowVersion: number },
    ) => Promise<void>,
  ): Promise<AuthorityVisitDetail> {
    const { caller, scope } = this.callerOf(request, ids.projectId);
    const change = {
      id: ids.inspectionId,
      expectedRowVersion: parseIfMatch(request.headers['if-match']),
    };
    const detail = await this.database.withScope(scope, async (tx) => {
      await work(tx, caller, change);
      return this.reads.detail(tx, caller, ids.inspectionId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  private async answerAction(
    request: FastifyRequest,
    reply: FastifyReply,
    ids: { readonly projectId: string; readonly actionId: string },
    work: (tx: TenantTransaction, caller: Caller, change: ActionChange) => Promise<void>,
  ): Promise<AuthorityAction> {
    const identified = this.callerOf(request, ids.projectId);
    const { caller, scope } = identified;
    const change = {
      id: ids.actionId,
      expectedRowVersion: parseIfMatch(request.headers['if-match']),
      actor: actorOf(identified),
    };
    const action = await this.database.withScope(scope, async (tx) => {
      await work(tx, caller, change);
      return this.reads.action(tx, caller, ids.actionId);
    });
    reply.header('etag', formatRowVersionEtag(action.rowVersion));
    return action;
  }

  private async post(
    post: Post,
    authorise: () => void,
    work: (tx: TenantTransaction) => Promise<AuthorityVisitDetail>,
  ): Promise<AuthorityVisitDetail> {
    const { caller, scope } = post.identified;
    const answered = await runIdempotentPost(this.idempotency, {
      caller,
      scope,
      keyHeader: keyOf(post.request),
      routeTemplate: post.routeTemplate,
      pathParams: post.pathParams,
      body: post.body,
      status: post.status,
      authorise,
      work,
    });
    post.reply.status(answered.status).headers(answered.headers);
    return answered.body;
  }

  private callerOf(request: FastifyRequest, projectId: string): Identified {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (principal === undefined || scope === undefined) throw forbidden();
    return { caller: { principal, projectId }, scope };
  }
}

const actorOf = ({ caller, scope }: Identified) => ({
  userId: caller.principal.userId,
  organisationId: caller.principal.orgId,
  participantId: scope.participantId ?? '',
});
