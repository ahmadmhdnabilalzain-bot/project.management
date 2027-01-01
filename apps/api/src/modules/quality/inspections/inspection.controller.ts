import {
  acceptCommentActionRoute,
  cancelInspectionRequestSchema,
  cancelInspectionRoute,
  type CancelInspectionRequest,
  completeCommentActionRoute,
  createInspectionRequestSchema,
  createInspectionRoute,
  type CreateInspectionRequest,
  editInspectionRequestSchema,
  editInspectionRoute,
  type EditInspectionRequest,
  getInspectionRoute,
  inspectionChoicesRoute,
  type InspectionChoices,
  type InspectionDetail,
  type InspectionList,
  inspectionSlotRequestSchema,
  inspectionSlotRoute,
  type InspectionSlotRequest,
  listInspectionsQuerySchema,
  listInspectionsRoute,
  type ListInspectionsQuery,
  newInspectionAttemptRoute,
  putChecklistRequestSchema,
  type PutChecklistRequest,
  putCommentActionsRequestSchema,
  putCommentActionsRoute,
  type PutCommentActionsRequest,
  putInspectionChecklistRoute,
  submitInspectionRequestSchema,
  submitInspectionRoute,
  type SubmitInspectionRequest,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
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
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { InspectionBookingService } from './inspection-booking.service.js';
import { InspectionCommands, type Answered } from './inspection.commands.js';
import { inspectionForbidden } from './inspection.errors.js';
import { type Caller, InspectionReads } from './inspection.read.js';
import { inspectionRoute } from './inspection.resource.js';
import { type Change, InspectionService } from './inspection.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('inspections', 'createdAt desc,id desc');

interface At {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly inspectionId: string;
}

/** Identify the caller, open the scope, call the service. */
@Controller()
export class InspectionController {
  constructor(
    @Inject(InspectionService) private readonly service: InspectionService,
    @Inject(InspectionBookingService) private readonly booking: InspectionBookingService,
    @Inject(InspectionReads) private readonly reads: InspectionReads,
    @Inject(InspectionCommands) private readonly commands: InspectionCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listInspectionsRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listInspectionsQuerySchema)) query: ListInspectionsQuery,
  ): Promise<InspectionList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.reads.list(tx, caller, { ...filter, after }, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(inspectionChoicesRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<InspectionChoices> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.reads.choices(tx, caller));
  }

  @Route(getInspectionRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, inspectionId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createInspectionRoute)
  @RequirePermission('wir:create', inspectionRoute('wir:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createInspectionRequestSchema)) body: CreateInspectionRequest,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: createInspectionRoute.path, params: {} },
        body,
        status: 201,
        authorise: () => {
          this.service.assertMayCreate(caller);
          return Promise.resolve();
        },
        work: (tx) => this.service.create(tx, caller, body),
      }),
    );
  }

  @Route(editInspectionRoute)
  @RequirePermission('wir:edit', inspectionRoute('wir:edit'))
  edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(editInspectionRequestSchema)) body: EditInspectionRequest,
  ): Promise<InspectionDetail> {
    return this.change({ request, reply, projectId, inspectionId }, (tx, change) =>
      this.service.edit(tx, change, body),
    );
  }

  @Route(putInspectionChecklistRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  checklist(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(putChecklistRequestSchema)) body: PutChecklistRequest,
  ): Promise<InspectionDetail> {
    return this.change({ request, reply, projectId, inspectionId }, (tx, change) =>
      this.service.putChecklist(tx, change, body),
    );
  }

  @Route(putCommentActionsRoute)
  @RequirePermission('wir:inspect', inspectionRoute('wir:inspect'))
  commentActions(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(putCommentActionsRequestSchema)) body: PutCommentActionsRequest,
  ): Promise<InspectionDetail> {
    return this.change({ request, reply, projectId, inspectionId }, (tx, change) =>
      this.service.putCommentActions(tx, change, body),
    );
  }

  @Route(submitInspectionRoute)
  @RequirePermission('wir:submit', inspectionRoute('wir:submit'))
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(submitInspectionRequestSchema)) body: SubmitInspectionRequest,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, submitInspectionRoute.path, body, (tx, change) => {
      const { scope } = this.callerOf(request, projectId);
      const actor = {
        userId: change.caller.principal.userId,
        organisationId: change.caller.principal.orgId,
        participantId: scope.participantId ?? '',
      };
      return this.booking.submit(tx, { ...change, actor }, body);
    });
  }

  /** Both sides book: the service decides which of the two this action belongs to. */
  @Route(inspectionSlotRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  book(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(inspectionSlotRequestSchema)) body: InspectionSlotRequest,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, inspectionSlotRoute.path, body, (tx, change) =>
      this.booking.book(tx, change, body),
    );
  }

  @Route(newInspectionAttemptRoute)
  @RequirePermission('wir:submit', inspectionRoute('wir:submit'))
  newAttempt(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, newInspectionAttemptRoute.path, {}, (tx, change) =>
      this.service.newAttempt(tx, change),
    );
  }

  @Route(cancelInspectionRoute)
  @RequirePermission('wir:edit', inspectionRoute('wir:edit'))
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(cancelInspectionRequestSchema)) body: CancelInspectionRequest,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, cancelInspectionRoute.path, body, (tx, change) =>
      this.booking.cancel(tx, change, body.reason),
    );
  }

  @Route(completeCommentActionRoute)
  @RequirePermission('wir:edit', inspectionRoute('wir:edit'))
  complete(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, completeCommentActionRoute.path, { actionId }, (tx, change) =>
      this.service.completeAction(tx, change, actionId),
    );
  }

  @Route(acceptCommentActionRoute)
  @RequirePermission('wir:approve', inspectionRoute('wir:approve'))
  accept(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, acceptCommentActionRoute.path, { actionId }, (tx, change) =>
      this.service.acceptAction(tx, change, actionId),
    );
  }

  /** A `PATCH` or `PUT`: the version in `If-Match`, the request and its new `ETag` out. */
  private async change(
    { request, reply, projectId, inspectionId }: At,
    work: (tx: TenantTransaction, change: Change) => Promise<void>,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await work(tx, { caller, id: inspectionId, expectedRowVersion });
      return this.reads.detail(tx, caller, inspectionId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  /** A `POST`: the same under an idempotency key. */
  private async command(
    { request, reply, projectId, inspectionId }: At,
    template: string,
    body: unknown,
    work: (tx: TenantTransaction, change: Change) => Promise<void>,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template, params: { inspectionId } },
        body,
        status: 200,
        authorise: (tx) => this.reads.visible(tx, caller, inspectionId),
        work: async (tx) => {
          // Read inside the work: a replay returns the stored answer and checks no version.
          const expectedRowVersion = parseIfMatch(request.headers['if-match']);
          await work(tx, { caller, id: inspectionId, expectedRowVersion });
          return inspectionId;
        },
      }),
    );
  }

  private answer(reply: FastifyReply, result: Answered): InspectionDetail {
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const requestScope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || requestScope === undefined) throw inspectionForbidden();
    // The file sets are behind record grants, which read the acting company.
    const scope = { ...requestScope, partyOrgId: principal.orgId };
    const caller: Caller = { principal, projectId };
    return { caller, scope };
  }
}

const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header[0] : header;
};
