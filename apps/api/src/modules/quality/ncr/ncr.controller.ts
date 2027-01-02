import {
  acknowledgeNcrRoute,
  closeNcrRoute,
  createNcrRequestSchema,
  createNcrRoute,
  type CreateNcrRequest,
  editNcrRequestSchema,
  editNcrRoute,
  type EditNcrRequest,
  effectivenessNcrRoute,
  getNcrRoute,
  issueNcrRoute,
  listNcrsQuerySchema,
  listNcrsRoute,
  type NcrChoices,
  ncrChoicesRoute,
  type ListNcrsQuery,
  type NcrDetail,
  ncrEffectivenessRequestSchema,
  type NcrEffectivenessRequest,
  type NcrList,
  ncrRectifiedRequestSchema,
  type NcrRectifiedRequest,
  ncrReinspectionRequestSchema,
  type NcrReinspectionRequest,
  ncrResponseRequestSchema,
  type NcrResponseRequest,
  rectifiedNcrRoute,
  reinspectionNcrRoute,
  respondNcrRoute,
  voidNcrRequestSchema,
  voidNcrRoute,
  type VoidNcrRequest,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { inspectionRoute as onProject } from '../inspections/inspection.resource.js';
import type { RecordCommands } from '../record.commands.js';
import { NcrChoiceReads } from './ncr.choices.js';
import { NcrCloseService } from './ncr-close.service.js';
import { NcrDraftService } from './ncr-draft.service.js';
import { NcrResponseService } from './ncr-response.service.js';
import { answer, callerOf, keyOf, NcrActions } from './ncr.actions.js';
import { NcrCommands } from './ncr.commands.js';
import { NcrReads } from './ncr.read.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('ncrs', 'createdAt desc,id desc');

/** Identify the caller, open the scope, call the service. */
@Controller()
export class NcrController {
  constructor(
    @Inject(NcrDraftService) private readonly drafts: NcrDraftService,
    @Inject(NcrResponseService) private readonly answers: NcrResponseService,
    @Inject(NcrCloseService) private readonly closing: NcrCloseService,
    @Inject(NcrReads) private readonly reads: NcrReads,
    @Inject(NcrChoiceReads) private readonly offers: NcrChoiceReads,
    @Inject(NcrCommands) private readonly commands: RecordCommands<NcrDetail>,
    @Inject(NcrActions) private readonly command: NcrActions,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(ncrChoicesRoute)
  @RequirePermission('ncr:view', onProject('ncr:view'))
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<NcrChoices> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.offers.choices(tx, caller));
  }

  @Route(listNcrsRoute)
  @RequirePermission('ncr:view', onProject('ncr:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listNcrsQuerySchema)) query: ListNcrsQuery,
  ): Promise<NcrList> {
    const { caller, scope } = callerOf(request, projectId);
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

  @Route(getNcrRoute)
  @RequirePermission('ncr:view', onProject('ncr:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
  ): Promise<NcrDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, ncrId, scope.participantId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createNcrRoute)
  @RequirePermission('ncr:create', onProject('ncr:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createNcrRequestSchema)) body: CreateNcrRequest,
  ): Promise<NcrDetail> {
    const { caller, scope } = callerOf(request, projectId);
    return answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: createNcrRoute.path, params: {} },
        body,
        status: 201,
        authorise: () => {
          this.drafts.assertMayCreate(caller);
          return Promise.resolve();
        },
        work: (tx) => this.drafts.create(tx, caller, body),
      }),
    );
  }

  @Route(editNcrRoute)
  @RequirePermission('ncr:edit', onProject('ncr:edit'))
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(editNcrRequestSchema)) body: EditNcrRequest,
  ): Promise<NcrDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await this.drafts.edit(tx, { caller, id: ncrId, expectedRowVersion }, body);
      return this.reads.detail(tx, caller, ncrId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(issueNcrRoute)
  @RequirePermission('ncr:issue', onProject('ncr:issue'))
  issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, issueNcrRoute.path, {}, (tx, change) =>
      this.drafts.issue(tx, change),
    );
  }

  @Route(voidNcrRoute)
  @RequirePermission('ncr:issue', onProject('ncr:issue'))
  withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(voidNcrRequestSchema)) body: VoidNcrRequest,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, voidNcrRoute.path, body, (tx, change) =>
      this.drafts.withdraw(tx, change, body.reason),
    );
  }

  @Route(acknowledgeNcrRoute)
  @RequirePermission('ncr:respond', onProject('ncr:respond'))
  acknowledge(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, acknowledgeNcrRoute.path, {}, (tx, change) =>
      this.answers.acknowledge(tx, change),
    );
  }

  @Route(respondNcrRoute)
  @RequirePermission('ncr:respond', onProject('ncr:respond'))
  respond(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(ncrResponseRequestSchema)) body: NcrResponseRequest,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    const { scope } = callerOf(request, projectId);
    return this.command.run(at, respondNcrRoute.path, body, (tx, change) => {
      const actor = {
        userId: change.caller.principal.userId,
        organisationId: change.caller.principal.orgId,
        participantId: scope.participantId ?? '',
      };
      return this.answers.respond(tx, { ...change, actor }, body);
    });
  }

  @Route(rectifiedNcrRoute)
  @RequirePermission('ncr:respond', onProject('ncr:respond'))
  rectified(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(ncrRectifiedRequestSchema)) body: NcrRectifiedRequest,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, rectifiedNcrRoute.path, body, (tx, change) =>
      this.answers.rectified(tx, change, body.note),
    );
  }

  @Route(reinspectionNcrRoute)
  @RequirePermission('ncr:respond', onProject('ncr:respond'))
  reinspection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(ncrReinspectionRequestSchema)) body: NcrReinspectionRequest,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, reinspectionNcrRoute.path, body, (tx, change) =>
      this.answers.linkReinspection(tx, change, body.inspectionRequestId),
    );
  }

  @Route(closeNcrRoute)
  @RequirePermission('ncr:close', onProject('ncr:close'))
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, closeNcrRoute.path, {}, (tx, change) =>
      this.closing.close(tx, change),
    );
  }

  @Route(effectivenessNcrRoute)
  @RequirePermission('ncr:verify', onProject('ncr:verify'))
  effectiveness(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(ncrEffectivenessRequestSchema)) body: NcrEffectivenessRequest,
  ): Promise<NcrDetail> {
    const at = { request, reply, projectId, ncrId };
    return this.command.run(at, effectivenessNcrRoute.path, body, (tx, change) =>
      this.closing.checkEffectiveness(tx, change, body.note),
    );
  }
}
