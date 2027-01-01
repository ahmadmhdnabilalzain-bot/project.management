import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import { createSignatureChallengeRoute, type SignatureChallengeResponse } from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  type PrincipalRequest,
} from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { StepChallengeCommands } from './services/step-challenge.commands.js';
import { SigningRateLimitedError } from './signature.errors.js';

@Controller()
export class SignatureChallengeController {
  constructor(@Inject(StepChallengeCommands) private readonly commands: StepChallengeCommands) {}

  /** The permission depends on the step and the outcome: `StepDecisionService` decides it. */
  @Route(createSignatureChallengeRoute)
  @AuthorisedInService()
  async create(
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Body() body: unknown,
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SignatureChallengeResponse> {
    const principal = getRequestPrincipal(request);
    const { scope } = request;
    if (principal === undefined || scope === undefined) {
      throw new Error('The policy guard admits no caller without a seat to this route.');
    }
    try {
      const response = await this.commands.create({
        principal,
        scope,
        projectId,
        headers: request.headers,
        body,
        request,
      });
      void reply.status(201);
      return response;
    } catch (error) {
      if (error instanceof SigningRateLimitedError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }
}
