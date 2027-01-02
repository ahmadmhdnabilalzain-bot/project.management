import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { keyedPost } from '../tendering.commands.js';
import { idParamSchema } from '../tendering.contract.js';
import { tenderRequest } from '../tendering.controller.js';
import {
  type AddNormalisationRequest,
  addNormalisationRoute,
  addNormalisationSchema,
  type NormalisationCreated,
} from './normalisation.contract.js';
import { NormalisationService } from './normalisation.service.js';

/** HTTP transport of the adjustments made to opened bids. */
@Controller()
export class NormalisationController {
  constructor(
    @Inject(NormalisationService) private readonly service: NormalisationService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(addNormalisationRoute)
  @AuthorisedInService()
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
    @Param('bidId', new ZodValidationPipe(idParamSchema)) bidId: string,
    @Body(new ZodValidationPipe(addNormalisationSchema)) body: AddNormalisationRequest,
  ): Promise<NormalisationCreated> {
    const { caller, scope } = tenderRequest(request, projectId);
    const result = await keyedPost(
      this.idempotency,
      { caller, scope, headers: request.headers },
      {
        routeTemplate: addNormalisationRoute.path,
        pathParams: { projectId, tenderId, bidId },
        body,
        status: 201,
      },
      async (tx) => ({ body: await this.service.add(tx, caller, { tenderId, bidId }, body) }),
      (tx) => this.service.assertMayAdjust(tx, caller, tenderId),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }
}
