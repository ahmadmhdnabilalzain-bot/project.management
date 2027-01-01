import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  changeProgrammeRoute,
  type ChangeProgramme,
  changeProgrammeSchema,
  createProgrammeRoute,
  type CreateProgramme,
  createProgrammeSchema,
  getProgrammeRoute,
  PROBLEM_CODES,
  type Programme,
  type ProgrammeReceipt,
  type RouteContract,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { planResource } from '../progress/plan.resource.js';
import { type ProgrammeCaller, ProgrammeService } from './programme.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

interface Command {
  readonly route: RouteContract;
  readonly status: 200 | 201;
  /** What makes two requests the same one: the body, and the version it was written against. */
  readonly body: unknown;
  readonly work: (tx: TenantTransaction, caller: ProgrammeCaller) => Promise<ProgrammeReceipt>;
}

/**
 * HTTP transport of the programme. It is the main contractor's, like the baseline: the same
 * resource decides who reads and writes it.
 */
@Controller()
export class ProgrammeController {
  constructor(
    @Inject(ProgrammeService) private readonly service: ProgrammeService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(getProgrammeRoute)
  @RequirePermission('schedule:view', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<Programme> {
    const caller = callerOf(request);
    const programme = await this.database.withScope(
      { tenantId: caller.tenantId, projectId },
      (tx) => this.service.get(tx, caller, projectId),
    );
    reply.header('etag', formatRowVersionEtag(programme.rowVersion));
    return programme;
  }

  @Route(createProgrammeRoute)
  @RequirePermission('schedule:edit', planResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createProgrammeSchema)) body: CreateProgramme,
  ): Promise<unknown> {
    return this.run(request, reply, projectId, {
      route: createProgrammeRoute,
      status: 201,
      body,
      work: (tx, caller) => this.service.create(tx, caller, projectId, body),
    });
  }

  @Route(changeProgrammeRoute)
  @RequirePermission('schedule:edit', planResource)
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(changeProgrammeSchema)) body: ChangeProgramme,
  ): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    return this.run(request, reply, projectId, {
      route: changeProgrammeRoute,
      status: 200,
      body: { version, change: body },
      work: (tx, caller) => this.service.change(tx, caller, projectId, version, body),
    });
  }

  /** One idempotent command: key, fingerprint, replay, and one transaction around the work. */
  private async run(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    command: Command,
  ): Promise<unknown> {
    const caller = callerOf(request);
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        projectId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: command.route.path,
          pathParams: { projectId },
          body: command.body,
        }),
      },
      async (tx) => {
        const receipt = await command.work(tx, caller);
        return {
          status: command.status,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(receipt.rowVersion),
          },
          body: receipt,
        };
      },
    );
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }
}

function callerOf(request: FastifyRequest): ProgrammeCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, userId, orgId };
}
