import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  closeoutApplicabilitySchema,
  type CloseoutApplicability,
  type CloseoutItemDetail,
  type CloseoutItemList,
  createCloseoutItemRoute,
  createCloseoutItemSchema,
  type CreateCloseoutItem,
  generateCloseoutItemsRoute,
  type GenerateCloseoutItemsResult,
  getCloseoutItemRoute,
  listCloseoutItemsRoute,
  type ListCloseoutItemsQuery,
  listCloseoutItemsQuerySchema,
  setCloseoutApplicabilityRoute,
  submitCloseoutItemRoute,
  type CloseoutReason,
  closeoutReasonSchema,
  reopenCloseoutItemRoute,
  type RequestCloseoutDueDate,
  requestCloseoutDueDateRoute,
  requestCloseoutDueDateSchema,
  requestCloseoutWaiverRoute,
  submitCloseoutItemSchema,
  type SubmitCloseoutItem,
  updateCloseoutItemRoute,
  updateCloseoutItemSchema,
  type UpdateCloseoutItem,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { CloseoutItemService } from './closeout-item.service.js';
import { HandoverCommands } from './handover.commands.js';
import { handoverRequest, idPipe, send } from './handover.request.js';

const etag = (reply: FastifyReply, item: CloseoutItemDetail): CloseoutItemDetail => {
  reply.header('etag', formatRowVersionEtag(item.rowVersion));
  return item;
};

/** Who may write depends on which company provides the item, so the services decide. */
@Controller()
export class CloseoutItemController {
  constructor(
    @Inject(CloseoutItemService) private readonly items: CloseoutItemService,
    @Inject(HandoverCommands) private readonly commands: HandoverCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listCloseoutItemsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listCloseoutItemsQuerySchema)) query: ListCloseoutItemsQuery,
  ): Promise<CloseoutItemList> {
    const { caller, scope } = handoverRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.items.list(tx, caller, query));
  }

  @Route(createCloseoutItemRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createCloseoutItemSchema)) body: CreateCloseoutItem,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.create(command, body));
  }

  @Route(generateCloseoutItemsRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async generate(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<GenerateCloseoutItemsResult> {
    const { caller, scope } = handoverRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.items.generate(tx, caller));
  }

  @Route(getCloseoutItemRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
  ): Promise<CloseoutItemDetail> {
    const { caller, scope } = handoverRequest(request, projectId);
    const item = await this.database.withScope(scope, (tx) => this.items.get(tx, caller, itemId));
    return etag(reply, item);
  }

  @Route(updateCloseoutItemRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(updateCloseoutItemSchema)) body: UpdateCloseoutItem,
  ): Promise<CloseoutItemDetail> {
    const { caller, scope } = handoverRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const item = await this.database.withScope(scope, (tx) =>
      this.items.update(tx, caller, itemId, body, ifMatch),
    );
    return etag(reply, item);
  }

  @Route(setCloseoutApplicabilityRoute)
  @AuthorisedInService()
  async setApplicability(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(closeoutApplicabilitySchema)) body: CloseoutApplicability,
  ): Promise<CloseoutItemDetail> {
    const { caller, scope } = handoverRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const item = await this.database.withScope(scope, (tx) =>
      this.items.setApplicability(tx, caller, itemId, body, ifMatch),
    );
    return etag(reply, item);
  }

  @Route(submitCloseoutItemRoute)
  @AuthorisedInService()
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(submitCloseoutItemSchema)) body: SubmitCloseoutItem,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.submit(command, itemId, body));
  }

  @Route(requestCloseoutWaiverRoute)
  @AuthorisedInService()
  async requestWaiver(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(closeoutReasonSchema)) body: CloseoutReason,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.requestWaiver(command, itemId, body));
  }

  @Route(requestCloseoutDueDateRoute)
  @AuthorisedInService()
  async requestDueDate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(requestCloseoutDueDateSchema)) body: RequestCloseoutDueDate,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.requestDueDate(command, itemId, body));
  }

  @Route(reopenCloseoutItemRoute)
  @AuthorisedInService()
  async reopen(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(closeoutReasonSchema)) body: CloseoutReason,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.reopen(command, itemId, body));
  }
}
