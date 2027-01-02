import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { keyedPost } from '../tendering.commands.js';
import { idParamSchema } from '../tendering.contract.js';
import { tenderRequest } from '../tendering.controller.js';
import {
  confirmOpeningRoute,
  getOpeningRoute,
  type OpeningResponse,
  type StartOpeningRequest,
  startOpeningRoute,
  startOpeningSchema,
} from './opening.contract.js';
import { OpeningService } from './opening.service.js';

const id = () => new ZodValidationPipe(idParamSchema);

/** HTTP transport of a tender's openings. */
@Controller()
export class OpeningController {
  constructor(
    @Inject(OpeningService) private readonly service: OpeningService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(startOpeningRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async start(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id()) projectId: string,
    @Param('tenderId', id()) tenderId: string,
    @Body(new ZodValidationPipe(startOpeningSchema)) body: StartOpeningRequest,
  ): Promise<OpeningResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const result = await keyedPost(
      this.idempotency,
      { caller, scope, headers: request.headers },
      {
        routeTemplate: startOpeningRoute.path,
        pathParams: { projectId, tenderId },
        body,
        status: 200,
      },
      async (tx) => ({ body: await this.service.start(tx, caller, tenderId, body) }),
      (tx) => this.service.assertMayOpen(tx, caller, tenderId),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  @Route(getOpeningRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', id()) projectId: string,
    @Param('tenderId', id()) tenderId: string,
    @Param('openingId', id()) openingId: string,
  ): Promise<OpeningResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    return this.database.withScope(scope, (tx) =>
      this.service.get(tx, caller, tenderId, openingId),
    );
  }

  @Route(confirmOpeningRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async confirm(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id()) projectId: string,
    @Param('tenderId', id()) tenderId: string,
    @Param('openingId', id()) openingId: string,
  ): Promise<OpeningResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const result = await keyedPost(
      this.idempotency,
      { caller, scope, headers: request.headers },
      {
        routeTemplate: confirmOpeningRoute.path,
        pathParams: { projectId, tenderId, openingId },
        body: {},
        status: 200,
      },
      async (tx) => ({
        body: await this.service.confirm(tx, caller, { tenderId, openingId }, request),
      }),
      (tx) => this.service.assertMayOpen(tx, caller, tenderId),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }
}
