import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  PROBLEM_CODES,
  type RecordProgressEntry,
  recordProgressEntryRoute,
  recordProgressEntrySchema,
  type VerifyProgressEntry,
  verifyProgressEntryRoute,
  verifyProgressEntrySchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { type CommandRequest, type CommandResult, ProgressCommands } from './progress.commands.js';
import { entryBodyResource, entryPathResource } from './progress.resource.js';

const idPipe = new ZodValidationPipe(z.uuid());

function commandRequest(request: FastifyRequest, projectId: string): CommandRequest {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { caller: { tenantId, userId, orgId }, projectId, headers: request.headers };
}

function send(reply: FastifyReply, { response, replayed }: CommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}

/** HTTP transport of the progress commands: identify, parse, call, shape. */
@Controller()
export class ProgressController {
  constructor(@Inject(ProgressCommands) private readonly commands: ProgressCommands) {}

  @Route(recordProgressEntryRoute)
  @RequirePermission('progress:edit', entryBodyResource)
  async record(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(recordProgressEntrySchema)) body: RecordProgressEntry,
  ): Promise<unknown> {
    return send(reply, await this.commands.recordEntry(commandRequest(request, projectId), body));
  }

  @Route(verifyProgressEntryRoute)
  @RequirePermission('progress:verify', entryPathResource)
  async verify(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('entryId', idPipe) entryId: string,
    @Body(new ZodValidationPipe(verifyProgressEntrySchema)) body: VerifyProgressEntry,
  ): Promise<unknown> {
    return send(
      reply,
      await this.commands.verify(commandRequest(request, projectId), entryId, body),
    );
  }
}
