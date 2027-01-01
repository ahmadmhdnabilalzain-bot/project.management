import {
  MATERIAL_INSPECTION,
  cancelInspectionRequestSchema,
  type CancelInspectionRequest,
  createMaterialInspectionRequestSchema,
  type CreateMaterialInspectionRequest,
  editMaterialInspectionRequestSchema,
  type EditMaterialInspectionRequest,
  type InspectionChoices,
  type InspectionDetail,
  type InspectionList,
  inspectionSlotRequestSchema,
  type InspectionSlotRequest,
  listInspectionsQuerySchema,
  type ListInspectionsQuery,
  putChecklistRequestSchema,
  type PutChecklistRequest,
  putCommentActionsRequestSchema,
  type PutCommentActionsRequest,
  submitInspectionRequestSchema,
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
const CURSOR = instantList('material-inspections', 'createdAt desc,id desc');

/** The same inspections for delivered material: `mir:*`, its own paths, the delivery (Q-3). */
@Controller()
export class MaterialInspectionController extends InspectionHttp {
  constructor(
    @Inject(InspectionService) private readonly service: InspectionService,
    @Inject(InspectionBookingService) private readonly booking: InspectionBookingService,
    @Inject(InspectionReads) private readonly reads: InspectionReads,
    @Inject(InspectionCommands) commands: InspectionCommands,
    @Inject(Database) database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {
    super('material', database, commands, reads);
  }

  @Route(MATERIAL_INSPECTION.list)
  @RequirePermission('mir:view', inspectionRoute('mir:view'))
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

  @Route(MATERIAL_INSPECTION.choices)
  @RequirePermission('mir:view', inspectionRoute('mir:view'))
  async choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<InspectionChoices> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.reads.choices(tx, caller));
  }

  @Route(MATERIAL_INSPECTION.get)
  @RequirePermission('mir:view', inspectionRoute('mir:view'))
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

  @Route(MATERIAL_INSPECTION.create)
  @RequirePermission('mir:create', inspectionRoute('mir:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createMaterialInspectionRequestSchema))
    body: CreateMaterialInspectionRequest,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: MATERIAL_INSPECTION.create.path, params: {} },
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

  @Route(MATERIAL_INSPECTION.edit)
  @RequirePermission('mir:edit', inspectionRoute('mir:edit'))
  edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(editMaterialInspectionRequestSchema))
    body: EditMaterialInspectionRequest,
  ): Promise<InspectionDetail> {
    return this.change({ request, reply, projectId, inspectionId }, (tx, change) =>
      this.service.edit(tx, change, body),
    );
  }

  @Route(MATERIAL_INSPECTION.checklist)
  @RequirePermission('mir:view', inspectionRoute('mir:view'))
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

  @Route(MATERIAL_INSPECTION.commentActions)
  @RequirePermission('mir:inspect', inspectionRoute('mir:inspect'))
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

  @Route(MATERIAL_INSPECTION.submit)
  @RequirePermission('mir:submit', inspectionRoute('mir:submit'))
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(submitInspectionRequestSchema)) body: SubmitInspectionRequest,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, MATERIAL_INSPECTION.submit.path, body, (tx, change) => {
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
  @Route(MATERIAL_INSPECTION.book)
  @RequirePermission('mir:view', inspectionRoute('mir:view'))
  book(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(inspectionSlotRequestSchema)) body: InspectionSlotRequest,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, MATERIAL_INSPECTION.book.path, body, (tx, change) =>
      this.booking.book(tx, change, body),
    );
  }

  @Route(MATERIAL_INSPECTION.newAttempt)
  @RequirePermission('mir:submit', inspectionRoute('mir:submit'))
  newAttempt(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, MATERIAL_INSPECTION.newAttempt.path, {}, (tx, change) =>
      this.service.newAttempt(tx, change),
    );
  }

  @Route(MATERIAL_INSPECTION.cancel)
  @RequirePermission('mir:edit', inspectionRoute('mir:edit'))
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Body(new ZodValidationPipe(cancelInspectionRequestSchema)) body: CancelInspectionRequest,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, MATERIAL_INSPECTION.cancel.path, body, (tx, change) =>
      this.booking.cancel(tx, change, body.reason),
    );
  }

  @Route(MATERIAL_INSPECTION.complete)
  @RequirePermission('mir:edit', inspectionRoute('mir:edit'))
  complete(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, MATERIAL_INSPECTION.complete.path, { actionId }, (tx, change) =>
      this.service.completeAction(tx, change, actionId),
    );
  }

  @Route(MATERIAL_INSPECTION.accept)
  @RequirePermission('mir:approve', inspectionRoute('mir:approve'))
  accept(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('inspectionId', idPipe) inspectionId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<InspectionDetail> {
    const at = { request, reply, projectId, inspectionId };
    return this.command(at, MATERIAL_INSPECTION.accept.path, { actionId }, (tx, change) =>
      this.service.acceptAction(tx, change, actionId),
    );
  }
}
