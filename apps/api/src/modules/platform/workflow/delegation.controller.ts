import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createWorkflowDelegationRoute,
  listWorkflowDelegationsRoute,
  revokeWorkflowDelegationRoute,
  type WorkflowDelegation,
  type WorkflowDelegations,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  type PrincipalRequest,
} from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { DelegationCommands, type DelegationCaller } from './delegation.commands.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** `approval_step:delegate`, decided by `DelegationService`. */
@Controller()
export class DelegationController {
  constructor(@Inject(DelegationCommands) private readonly commands: DelegationCommands) {}

  @Route(listWorkflowDelegationsRoute)
  @AuthorisedInService()
  async list(
    @Param('projectId', idPipe) projectId: string,
    @Req() request: PrincipalRequest,
  ): Promise<WorkflowDelegations> {
    return this.commands.list(callerOf(request, projectId));
  }

  @Route(createWorkflowDelegationRoute)
  @AuthorisedInService()
  async create(
    @Param('projectId', idPipe) projectId: string,
    @Body() body: unknown,
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<WorkflowDelegation> {
    const caller = callerOf(request, projectId);
    const result = await this.commands.create(caller, request.headers, body);
    void reply.status(201).headers(result.replayed ? { 'idempotent-replayed': 'true' } : {});
    return result.delegation;
  }

  @Route(revokeWorkflowDelegationRoute)
  @AuthorisedInService()
  @HttpCode(204)
  async revoke(
    @Param('projectId', idPipe) projectId: string,
    @Param('id', idPipe) id: string,
    @Req() request: PrincipalRequest,
  ): Promise<void> {
    await this.commands.revoke(callerOf(request, projectId), id);
  }
}

function callerOf(request: PrincipalRequest, projectId: string): DelegationCaller {
  const principal = getRequestPrincipal(request);
  const { scope } = request;
  if (principal === undefined || scope === undefined) {
    throw new Error('The policy guard admits no caller without a seat to this route.');
  }
  return { principal, scope, projectId };
}
