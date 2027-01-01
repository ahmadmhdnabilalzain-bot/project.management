import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  getProjectCodeBasisRoute,
  PROBLEM_CODES,
  type ProjectCodeBasisResponse,
  putProjectCodeBasisRequestSchema,
  putProjectCodeBasisRoute,
  type PutProjectCodeBasisRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CompanyRoute,
  getRequestPrincipal,
  RequirePermission,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { installationAiSettings } from '../assistant/assistant.resources.js';
import { type CodeBasisCaller, CodeBasisService } from './code-basis.service.js';
import { codeBasisOfProject } from './hints.resources.js';

const projectPipe = new ZodValidationPipe(z.uuid());

function callerOf(request: FastifyRequest): CodeBasisCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return { tenantId: principal.tenantId, userId: principal.userId };
}

function tagged(reply: FastifyReply, body: ProjectCodeBasisResponse): ProjectCodeBasisResponse {
  reply.header('etag', formatRowVersionEtag(body.rowVersion));
  return body;
}

/** HTTP transport of a project's code basis (design `docs/design/ai-review-hints.md` §8.2). */
@Controller()
export class CodeBasisController {
  constructor(@Inject(CodeBasisService) private readonly basis: CodeBasisService) {}

  @Route(getProjectCodeBasisRoute)
  @RequirePermission('code_basis:view', codeBasisOfProject)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<ProjectCodeBasisResponse> {
    return tagged(reply, await this.basis.get(callerOf(request), projectId));
  }

  @Route(putProjectCodeBasisRoute)
  @CompanyRoute()
  @RequirePermission('code_basis:edit', installationAiSettings)
  async put(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(putProjectCodeBasisRequestSchema)) body: PutProjectCodeBasisRequest,
  ): Promise<ProjectCodeBasisResponse> {
    const version = parseIfMatch(ifMatch);
    return tagged(reply, await this.basis.replace(callerOf(request), projectId, version, body));
  }
}
