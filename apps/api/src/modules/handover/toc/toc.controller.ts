import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type CreateToc,
  createTocRoute,
  createTocSchema,
  getTocRoute,
  listTocsRoute,
  requestTocRoute,
  type TocDetail,
  type TocList,
  type UpdateToc,
  updateTocRoute,
  updateTocSchema,
  withdrawTocRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { handoverRequest, idPipe, send } from '../handover.request.js';
import { TocCommands } from './toc.commands.js';
import { TocService } from './toc.service.js';

const etag = (reply: FastifyReply, record: TocDetail): TocDetail => {
  reply.header('etag', formatRowVersionEtag(record.rowVersion));
  return record;
};

/** Who may do what depends on the company's place in the certificate, so the services decide. */
@Controller()
export class TocController {
  constructor(
    @Inject(TocService) private readonly tocs: TocService,
    @Inject(TocCommands) private readonly commands: TocCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listTocsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<TocList> {
    const { caller, scope } = handoverRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.tocs.list(tx, caller));
  }

  @Route(getTocRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tocId', idPipe) tocId: string,
  ): Promise<TocDetail> {
    const { caller, scope } = handoverRequest(request, projectId);
    const record = await this.database.withScope(scope, (tx) => this.tocs.get(tx, caller, tocId));
    return etag(reply, record);
  }

  @Route(createTocRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createTocSchema)) body: CreateToc,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.create(command, body));
  }

  @Route(updateTocRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tocId', idPipe) tocId: string,
    @Body(new ZodValidationPipe(updateTocSchema)) body: UpdateToc,
  ): Promise<TocDetail> {
    const { caller, scope } = handoverRequest(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const record = await this.database.withScope(scope, (tx) =>
      this.tocs.update(tx, caller, tocId, { change: body, expectedRowVersion }),
    );
    return etag(reply, record);
  }

  @Route(requestTocRoute)
  @AuthorisedInService()
  async request(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tocId', idPipe) tocId: string,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.request(command, tocId));
  }

  @Route(withdrawTocRoute)
  @AuthorisedInService()
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('tocId', idPipe) tocId: string,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.withdraw(command, tocId));
  }
}
