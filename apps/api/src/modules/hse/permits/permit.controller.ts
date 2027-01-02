import {
  acceptPermitRoute,
  acknowledgeConflictSchema,
  acknowledgeConflictRoute,
  addPermitReadingRoute,
  addPermitReadingSchema,
  closePermitRoute,
  closePermitSchema,
  createPermitRoute,
  createPermitSchema,
  editPermitRoute,
  editPermitSchema,
  getPermitRoute,
  liftPermitSuspensionRoute,
  listPermitsQuerySchema,
  listPermitsRoute,
  permitChoicesRoute,
  permitReasonSchema,
  putPermitTeamRoute,
  putPermitTeamSchema,
  requestPermitRenewalRoute,
  renewPermitRoute,
  renewPermitSchema,
  submitPermitRoute,
  submitPermitSchema,
  suspendPermitRoute,
  type AcknowledgeConflict,
  type AddPermitReading,
  type ClosePermit,
  type CreatePermit,
  type EditPermit,
  type ListPermitsQuery,
  type PermitChoices,
  type PermitDetail,
  type PermitList,
  type PermitReason,
  type PutPermitTeam,
  type RenewPermit,
  type SubmitPermit,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { systemClock } from '../../../platform/events/clock.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { permitChoices } from './permit.choices.js';
import { PermitCommands } from './permit.commands.js';
import { PermitLifecycle } from './permit.lifecycle.service.js';
import { PermitRenewal } from './permit.renewal.service.js';
import { PermitReads } from './permit.read.js';
import { keyOf, PermitRequests } from './permit.requests.js';
import { anywhereRoute } from '../hse.resource.js';
import { PermitService } from './permit.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('permits', 'createdAt desc,id desc');

/** Identify the caller, open the scope, call the service. */
@Controller()
export class PermitController {
  constructor(
    @Inject(PermitService) private readonly service: PermitService,
    @Inject(PermitLifecycle) private readonly lifecycle: PermitLifecycle,
    @Inject(PermitRenewal) private readonly renewal: PermitRenewal,
    @Inject(PermitReads) private readonly reads: PermitReads,
    @Inject(PermitCommands) private readonly commands: PermitCommands,
    @Inject(PermitRequests) private readonly requests: PermitRequests,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listPermitsRoute)
  @RequirePermission('ptw:view', anywhereRoute('ptw:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listPermitsQuerySchema)) query: ListPermitsQuery,
  ): Promise<PermitList> {
    const { caller, scope } = this.requests.callerOf(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.reads.list(tx, caller, { ...filter, after }, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(permitChoicesRoute)
  @RequirePermission('ptw:view', anywhereRoute('ptw:view'))
  async choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<PermitChoices> {
    const { caller, scope } = this.requests.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => permitChoices(tx, caller, systemClock.now()));
  }

  @Route(getPermitRoute)
  @RequirePermission('ptw:view', anywhereRoute('ptw:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
  ): Promise<PermitDetail> {
    const { caller, scope } = this.requests.callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, permitId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createPermitRoute)
  @RequirePermission('ptw:create', anywhereRoute('ptw:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createPermitSchema)) body: CreatePermit,
  ): Promise<PermitDetail> {
    const { caller, scope } = this.requests.callerOf(request, projectId);
    return this.requests.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: createPermitRoute.path, params: {} },
        body,
        status: 201,
        authorise: () => {
          this.service.assertMayCreate(caller);
          return Promise.resolve();
        },
        work: (tx) => this.service.create(tx, caller, body),
      }),
    );
  }

  @Route(editPermitRoute)
  @RequirePermission('ptw:edit', anywhereRoute('ptw:edit'))
  edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(editPermitSchema)) body: EditPermit,
  ): Promise<PermitDetail> {
    return this.requests.change({ request, reply, projectId, permitId }, (tx, change) =>
      this.service.edit(tx, change, body),
    );
  }

  @Route(putPermitTeamRoute)
  @RequirePermission('ptw:edit', anywhereRoute('ptw:edit'))
  team(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(putPermitTeamSchema)) body: PutPermitTeam,
  ): Promise<PermitDetail> {
    return this.requests.change({ request, reply, projectId, permitId }, (tx, change) =>
      this.service.putTeam(tx, change, body),
    );
  }

  @Route(addPermitReadingRoute)
  @RequirePermission('ptw:edit', anywhereRoute('ptw:edit'))
  reading(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(addPermitReadingSchema)) body: AddPermitReading,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, addPermitReadingRoute.path, body, (tx, change) =>
      this.service.addReading(tx, change, body),
    );
  }

  @Route(submitPermitRoute)
  @RequirePermission('ptw:submit', anywhereRoute('ptw:submit'))
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(submitPermitSchema)) body: SubmitPermit,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, submitPermitRoute.path, body, (tx, change) => {
      const { scope } = this.requests.callerOf(request, projectId);
      const actor = {
        userId: change.caller.principal.userId,
        organisationId: change.caller.principal.orgId,
        participantId: scope.participantId ?? '',
      };
      return this.lifecycle.submit(tx, { ...change, actor }, body);
    });
  }

  @Route(acknowledgeConflictRoute)
  @RequirePermission('ptw:issue', anywhereRoute('ptw:issue'))
  acknowledge(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(acknowledgeConflictSchema)) body: AcknowledgeConflict,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, acknowledgeConflictRoute.path, body, (tx, change) =>
      this.lifecycle.acknowledge(tx, change, body),
    );
  }

  @Route(acceptPermitRoute)
  @RequirePermission('ptw:edit', anywhereRoute('ptw:edit'))
  accept(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, acceptPermitRoute.path, {}, (tx, change) =>
      this.lifecycle.accept(tx, change),
    );
  }

  @Route(requestPermitRenewalRoute)
  @RequirePermission('ptw:edit', anywhereRoute('ptw:edit'))
  requestRenewal(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(renewPermitSchema)) body: RenewPermit,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, requestPermitRenewalRoute.path, body, (tx, change) =>
      this.renewal.request(tx, change, body),
    );
  }

  @Route(renewPermitRoute)
  @RequirePermission('ptw:renew', anywhereRoute('ptw:renew'))
  renew(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(renewPermitSchema)) body: RenewPermit,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, renewPermitRoute.path, body, (tx, change) =>
      this.renewal.approve(tx, change, body),
    );
  }

  @Route(suspendPermitRoute)
  @RequirePermission('ptw:suspend', anywhereRoute('ptw:suspend'))
  suspend(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(permitReasonSchema)) body: PermitReason,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, suspendPermitRoute.path, body, (tx, change) =>
      this.lifecycle.suspend(tx, change, body.reason),
    );
  }

  @Route(liftPermitSuspensionRoute)
  @RequirePermission('ptw:suspend', anywhereRoute('ptw:suspend'))
  lift(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, liftPermitSuspensionRoute.path, {}, (tx, change) =>
      this.lifecycle.lift(tx, change),
    );
  }

  @Route(closePermitRoute)
  @RequirePermission('ptw:close', anywhereRoute('ptw:close'))
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('permitId', idPipe) permitId: string,
    @Body(new ZodValidationPipe(closePermitSchema)) body: ClosePermit,
  ): Promise<PermitDetail> {
    const at = { request, reply, projectId, permitId };
    return this.requests.command(at, closePermitRoute.path, body, (tx, change) =>
      this.lifecycle.close(tx, change, body),
    );
  }
}
