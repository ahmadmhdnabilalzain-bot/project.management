import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  askStepClarificationRoute,
  decideWorkflowStepRoute,
  reassignWorkflowStepRoute,
  stepDecisionParamSchema,
  type StepDecisionResponse,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import {
  AuthorisedInService,
  getRequestPrincipal,
  type PrincipalRequest,
} from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { ClarificationCommands } from './clarification.commands.js';
import { StepDecisionCommands } from './step-decision.commands.js';
import { StepReassignCommands } from './step-reassign.commands.js';

@Controller()
export class WorkflowDecisionController {
  constructor(
    @Inject(StepDecisionCommands) private readonly commands: StepDecisionCommands,
    @Inject(StepReassignCommands) private readonly reassignments: StepReassignCommands,
    @Inject(ClarificationCommands) private readonly clarifications: ClarificationCommands,
  ) {}

  /** `approval_step:reassign` on the step's company: `StepReassignService` decides it. */
  @Route(reassignWorkflowStepRoute)
  @AuthorisedInService()
  async reassign(
    @Param('projectId', new ZodValidationPipe(stepDecisionParamSchema)) projectId: string,
    @Param('stepId', new ZodValidationPipe(stepDecisionParamSchema)) stepId: string,
    @Body() body: unknown,
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StepDecisionResponse> {
    const principal = getRequestPrincipal(request);
    const { scope } = request;
    if (principal === undefined || scope === undefined) {
      throw new Error('The policy guard admits no caller without a seat to this route.');
    }
    const response = await this.reassignments.reassign({
      principal,
      scope,
      projectId,
      stepId,
      headers: request.headers,
      body,
    });
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  /** The permission depends on the step and the outcome: `StepDecisionService` decides it. */
  @Route(decideWorkflowStepRoute)
  @AuthorisedInService()
  async decide(
    @Param('projectId', new ZodValidationPipe(stepDecisionParamSchema)) projectId: string,
    @Param('stepId', new ZodValidationPipe(stepDecisionParamSchema)) stepId: string,
    @Body() body: unknown,
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StepDecisionResponse> {
    const principal = getRequestPrincipal(request);
    const { scope } = request;
    if (principal === undefined || scope === undefined) {
      throw new Error('The policy guard admits no caller without a seat to this route.');
    }
    const response = await this.commands.decide({
      principal,
      scope,
      projectId,
      stepId,
      headers: request.headers,
      body,
      request,
    });
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  /** Whoever may decide the step may ask: `StepDecisionService` decides it. */
  @Route(askStepClarificationRoute)
  @AuthorisedInService()
  async ask(
    @Param('projectId', new ZodValidationPipe(stepDecisionParamSchema)) projectId: string,
    @Param('stepId', new ZodValidationPipe(stepDecisionParamSchema)) stepId: string,
    @Body() body: unknown,
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StepDecisionResponse> {
    const principal = getRequestPrincipal(request);
    const { scope } = request;
    if (principal === undefined || scope === undefined) {
      throw new Error('The policy guard admits no caller without a seat to this route.');
    }
    const response = await this.clarifications.ask({
      principal,
      scope,
      projectId,
      stepId,
      headers: request.headers,
      body,
    });
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }
}
