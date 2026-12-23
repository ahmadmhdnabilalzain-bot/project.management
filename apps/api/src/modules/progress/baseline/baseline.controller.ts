import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  acknowledgeBaselineRoute,
  type ApproveBaseline,
  approveBaselineRoute,
  approveBaselineSchema,
  type Baseline,
  type BaselineItemPage,
  type BaselineListQuery,
  baselineListQuerySchema,
  type BaselinePage,
  getBaselineRoute,
  listBaselineItemsRoute,
  listBaselinesRoute,
  type LockBaseline,
  lockBaselineRoute,
  lockBaselineSchema,
  type ReturnBaseline,
  returnBaselineRoute,
  returnBaselineSchema,
  type RouteContract,
  submitBaselineRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { nextLink } from '../../../platform/http/next-link.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { commandRequest, readerOf, send } from '../plan-http.js';
import { planResource } from '../plan.resource.js';
import type { ProgressCaller } from '../progress.service.js';
import { BaselineService } from './baseline.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const listPipe = new ZodValidationPipe(baselineListQuerySchema);

interface BaselineStep {
  readonly route: RouteContract;
  readonly baselineId: string;
  readonly body: unknown;
  readonly work: (tx: TenantTransaction, caller: ProgressCaller) => Promise<Baseline>;
}

/**
 * HTTP transport of the baseline steps. `schedule:view` reads: the main contractor, the consultant
 * and the client, who see a draft only once it was submitted to them.
 */
@Controller()
export class BaselineController {
  constructor(
    @Inject(BaselineService) private readonly service: BaselineService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listBaselinesRoute)
  @RequirePermission('schedule:view', planResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(listPipe) query: BaselineListQuery,
  ): Promise<BaselinePage> {
    const reader = readerOf(request);
    const page = await this.database.withScope({ tenantId: reader.tenantId, projectId }, (tx) =>
      this.service.list(tx, reader, projectId, query),
    );
    link(reply, listBaselinesRoute.path.replace('{projectId}', projectId), page.page);
    return page;
  }

  @Route(getBaselineRoute)
  @RequirePermission('schedule:view', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
  ): Promise<Baseline> {
    const reader = readerOf(request);
    return this.database.withScope({ tenantId: reader.tenantId, projectId }, (tx) =>
      this.service.get(tx, reader, projectId, id),
    );
  }

  @Route(listBaselineItemsRoute)
  @RequirePermission('schedule:view', planResource)
  async items(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
    @Query(listPipe) query: BaselineListQuery,
  ): Promise<BaselineItemPage> {
    const reader = readerOf(request);
    const page = await this.database.withScope({ tenantId: reader.tenantId, projectId }, (tx) =>
      this.service.items(tx, reader, projectId, id, query),
    );
    const path = listBaselineItemsRoute.path
      .replace('{projectId}', projectId)
      .replace('{baselineId}', id);
    link(reply, path, page.page);
    return page;
  }

  @Route(submitBaselineRoute)
  @RequirePermission('schedule:baseline', planResource)
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
  ): Promise<unknown> {
    return this.run(request, reply, projectId, {
      route: submitBaselineRoute,
      baselineId: id,
      body: null,
      work: (tx, caller) => this.service.submit(tx, caller, projectId, id),
    });
  }

  @Route(approveBaselineRoute)
  @RequirePermission('baseline:approve', planResource)
  async approve(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
    @Body(new ZodValidationPipe(approveBaselineSchema)) body: ApproveBaseline,
  ): Promise<unknown> {
    return this.run(request, reply, projectId, {
      route: approveBaselineRoute,
      baselineId: id,
      body,
      work: (tx, caller) =>
        this.service.answer(tx, caller, projectId, id, {
          decision: 'no_objection',
          programmeSha256: body.programmeSha256,
        }),
    });
  }

  @Route(returnBaselineRoute)
  @RequirePermission('baseline:approve', planResource)
  async sendBack(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
    @Body(new ZodValidationPipe(returnBaselineSchema)) body: ReturnBaseline,
  ): Promise<unknown> {
    return this.run(request, reply, projectId, {
      route: returnBaselineRoute,
      baselineId: id,
      body,
      work: (tx, caller) =>
        this.service.answer(tx, caller, projectId, id, {
          decision: 'returned',
          programmeSha256: body.programmeSha256,
          comment: body.comment,
        }),
    });
  }

  @Route(lockBaselineRoute)
  @RequirePermission('schedule:baseline', planResource)
  async lock(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
    @Body(new ZodValidationPipe(lockBaselineSchema)) body: LockBaseline,
  ): Promise<unknown> {
    return this.run(request, reply, projectId, {
      route: lockBaselineRoute,
      baselineId: id,
      body,
      work: (tx, caller) => this.service.lock(tx, caller, projectId, id, body),
    });
  }

  @Route(acknowledgeBaselineRoute)
  @RequirePermission('baseline:acknowledge', planResource)
  async acknowledge(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('baselineId', idPipe) id: string,
  ): Promise<unknown> {
    return this.run(request, reply, projectId, {
      route: acknowledgeBaselineRoute,
      baselineId: id,
      body: null,
      work: (tx, caller) => this.service.acknowledge(tx, caller, projectId, id),
    });
  }

  /** One idempotent step: key, fingerprint, replay, and one transaction around the work. */
  private async run(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    step: BaselineStep,
  ): Promise<unknown> {
    const { caller, headers } = commandRequest(request, projectId);
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        projectId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: step.route.path,
          pathParams: { projectId, baselineId: step.baselineId },
          body: step.body,
        }),
      },
      async (tx) => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: await step.work(tx, caller),
      }),
    );
    return send(reply, result);
  }
}

function link(
  reply: FastifyReply,
  path: string,
  { limit, nextCursor }: { limit: number; nextCursor: string | null },
): void {
  if (nextCursor !== null) reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
}
