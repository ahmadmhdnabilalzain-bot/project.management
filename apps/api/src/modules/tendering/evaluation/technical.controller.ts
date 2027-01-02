import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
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
  getTechnicalRoute,
  type ReleaseRequest,
  type ReleaseResult,
  releaseSchema,
  releaseTechnicalRoute,
  type TechnicalResponse,
} from './technical.contract.js';
import { TechnicalService } from './technical.service.js';

/** HTTP transport of the technical side of the evaluation. */
@Controller()
export class TechnicalController {
  constructor(
    @Inject(TechnicalService) private readonly service: TechnicalService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(getTechnicalRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<TechnicalResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.service.get(tx, caller, tenderId));
  }

  @Route(releaseTechnicalRoute)
  @AuthorisedInService()
  async release(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
    @Param('bidId', new ZodValidationPipe(idParamSchema)) bidId: string,
    @Body(new ZodValidationPipe(releaseSchema)) body: ReleaseRequest,
  ): Promise<ReleaseResult> {
    const { caller, scope } = tenderRequest(request, projectId);
    const result = await keyedPost(
      this.idempotency,
      { caller, scope, headers: request.headers },
      {
        routeTemplate: releaseTechnicalRoute.path,
        pathParams: { projectId, tenderId, bidId },
        body,
        status: 201,
      },
      async (tx) => ({ body: await this.service.release(tx, caller, { tenderId, bidId }, body) }),
      (tx) => this.service.assertMayRelease(tx, caller, tenderId),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }
}
