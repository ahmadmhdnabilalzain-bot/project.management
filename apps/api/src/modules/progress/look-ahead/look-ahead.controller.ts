import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type CreateLookAheadItem,
  createLookAheadItemRoute,
  createLookAheadItemSchema,
  listLookAheadRoute,
  type LookAheadItem,
  type LookAheadList,
  type LookAheadQuery,
  lookAheadQuerySchema,
  type UpdateLookAheadItem,
  updateLookAheadItemRoute,
  updateLookAheadItemSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { commandRequest, readerOf, send } from '../plan-http.js';
import { runPlanCommand } from '../plan.commands.js';
import { lookAheadResource } from '../plan.resource.js';
import { LookAheadService } from './look-ahead.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the look-ahead list: identify, parse, call, shape. */
@Controller()
export class LookAheadController {
  constructor(
    @Inject(LookAheadService) private readonly service: LookAheadService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listLookAheadRoute)
  @RequirePermission('look_ahead:view', lookAheadResource)
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(lookAheadQuerySchema)) query: LookAheadQuery,
  ): Promise<LookAheadList> {
    const { tenantId } = readerOf(request);
    return this.database.withScope({ tenantId, projectId }, (tx) =>
      this.service.list(tx, projectId, query),
    );
  }

  @Route(createLookAheadItemRoute)
  @RequirePermission('look_ahead:edit', lookAheadResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createLookAheadItemSchema)) body: CreateLookAheadItem,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: createLookAheadItemRoute, params: {}, body, status: 201 },
      (tx) => this.service.create(tx, command.caller, projectId, body),
    );
    return send(reply, result);
  }

  @Route(updateLookAheadItemRoute)
  @RequirePermission('look_ahead:edit', lookAheadResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itemId', idPipe) id: string,
    @Body(new ZodValidationPipe(updateLookAheadItemSchema)) body: UpdateLookAheadItem,
  ): Promise<LookAheadItem> {
    const { caller, headers } = commandRequest(request, projectId);
    const expected = parseIfMatch(headers['if-match']);
    const item = await this.database.withScope({ tenantId: caller.tenantId, projectId }, (tx) =>
      this.service.update(tx, caller, projectId, id, body, expected),
    );
    reply.header('etag', formatRowVersionEtag(item.rowVersion));
    return item;
  }
}
