import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createMobilisationItemRoute,
  createMobilisationItemSchema,
  type CreateMobilisationItem,
  listMobilisationItemsRoute,
  type MobilisationItem,
  type MobilisationList,
  updateMobilisationItemRoute,
  updateMobilisationItemSchema,
  type UpdateMobilisationItem,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { TermsCommands } from './commercial-terms.commands.js';
import { created, scoped } from './commercial-terms.http.js';
import { MobilisationService } from './mobilisation.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on the contract, so the service decides. */
@Controller()
export class MobilisationController {
  constructor(
    @Inject(MobilisationService) private readonly mobilisation: MobilisationService,
    @Inject(TermsCommands) private readonly commands: TermsCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listMobilisationItemsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<MobilisationList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.mobilisation.list(tx, caller, contractId));
  }

  @Route(createMobilisationItemRoute)
  @AuthorisedInService()
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(createMobilisationItemSchema)) body: CreateMobilisationItem,
  ): Promise<unknown> {
    return created(
      this.commands,
      { request, reply, projectId },
      {
        permission: 'mobilisation:create',
        routeTemplate: createMobilisationItemRoute.path,
        pathParams: { projectId, contractId },
        body,
        create: (tx, caller) => this.mobilisation.create(tx, caller, contractId, body),
      },
    );
  }

  @Route(updateMobilisationItemRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('itemId', idPipe) itemId: string,
    @Body(new ZodValidationPipe(updateMobilisationItemSchema)) body: UpdateMobilisationItem,
  ): Promise<MobilisationItem> {
    const rowVersion = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    const ref = { contractId, itemId, rowVersion };
    const item = await scoped(exchange, (tx, caller) =>
      this.mobilisation.update(tx, caller, ref, body),
    );
    reply.header('etag', formatRowVersionEtag(item.rowVersion));
    return item;
  }
}
