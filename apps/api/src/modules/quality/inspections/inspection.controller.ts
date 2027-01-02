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
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { InspectionBookingService } from './inspection-booking.service.js';
import { InspectionCommands } from './inspection.commands.js';
import { InspectionHttp, keyOf } from './inspection.http.js';
import { InspectionReads } from './inspection.read.js';
import { inspectionRoute } from './inspection.resource.js';
import { InspectionService } from './inspection.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('inspections', 'createdAt desc,id desc');

/** Identify the caller, open the scope, call the service. */
@Controller()
export class InspectionController extends InspectionHttp {
  constructor(
    @Inject(InspectionService) private readonly service: InspectionService,
    @Inject(InspectionBookingService) private readonly booking: InspectionBookingService,
    @Inject(InspectionReads) private readonly reads: InspectionReads,
    @Inject(InspectionCommands) commands: InspectionCommands,
    @Inject(Database) database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {
    super('work', database, commands, reads);
  }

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
}
