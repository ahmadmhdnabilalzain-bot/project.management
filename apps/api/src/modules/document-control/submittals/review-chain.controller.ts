import {
  publishSubmittalReviewChainRoute,
  publishSubmittalReviewChainSchema,
  type SubmittalReviewChainVersion,
} from '@pm/contracts';
import { Body, Controller, Headers, HttpCode, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../../platform/authz/index.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { SubmittalReviewChainService } from './submittal-review-chain.service.js';

@Controller()
export class SubmittalReviewChainController {
  constructor(
    @Inject(SubmittalReviewChainService) private readonly chains: SubmittalReviewChainService,
  ) {}

  /** `workflow_template:publish`, which `ProjectTemplates` decides for the bound project. */
  @Route(publishSubmittalReviewChainRoute)
  @AuthorisedInService()
  @HttpCode(200)
  async publish(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body() body: unknown,
  ): Promise<SubmittalReviewChainVersion> {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (principal === undefined || scope === undefined) {
      throw new Error('The policy guard admits no caller without a seat to this route.');
    }
    const parsed = publishSubmittalReviewChainSchema.safeParse(body);
    if (!parsed.success) throw RequestValidationError.fromZod(parsed.error);
    return this.chains.publish({ principal, scope, projectId, keyHeader, body: parsed.data });
  }
}
