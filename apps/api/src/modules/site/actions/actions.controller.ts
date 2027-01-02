import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  acceptActionRoute,
  type ActionCheckRequest,
  actionCheckRequestSchema,
  type ActionNoteRequest,
  actionNoteRequestSchema,
  type ActionRemarkRequest,
  actionRemarkRequestSchema,
  flagActionRoute,
  getMeetingActionRoute,
  type ListMeetingActionsQuery,
  listMeetingActionsQuerySchema,
  listMeetingActionsRoute,
  type MeetingActionCommand,
  type MeetingActionDetailResponse,
  type MeetingActionListResponse,
  recordActionCheckRoute,
  reportActionDoneRoute,
  sendActionBackRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { MeetingCommands } from '../meetings/meeting.commands.js';
import { principalOf } from '../site-request.js';
import { meetingResource } from '../site.resource.js';
import { ActionsService, type ActionTarget } from './actions.service.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

const idPipe = new ZodValidationPipe(z.uuid());

interface Incoming {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly path: string;
  readonly projectId: string;
  readonly actionId: string;
  readonly ifMatch: string | undefined;
}

@Controller()
export class ActionsController {
  constructor(
    @Inject(ActionsService) private readonly actions: ActionsService,
    @Inject(MeetingCommands) private readonly commands: MeetingCommands,
  ) {}

  @Route(listMeetingActionsRoute)
  @RequirePermission('meeting_action:view', meetingResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listMeetingActionsQuerySchema)) query: ListMeetingActionsQuery,
  ): Promise<MeetingActionListResponse> {
    return this.actions.list(principalOf(request), projectId, query);
  }

  @Route(getMeetingActionRoute)
  @RequirePermission('meeting_action:view', meetingResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
  ): Promise<MeetingActionDetailResponse> {
    const found = await this.actions.get(principalOf(request), projectId, actionId);
    void reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(reportActionDoneRoute)
  @RequirePermission('meeting_action:edit', meetingResource)
  async reportDone(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(actionNoteRequestSchema)) body: ActionNoteRequest,
  ): Promise<MeetingActionDetailResponse> {
    const incoming = { request, reply, projectId, actionId, ifMatch };
    return this.take({ ...incoming, path: reportActionDoneRoute.path }, 'reportDone', body);
  }

  @Route(acceptActionRoute)
  @RequirePermission('meeting_action:close', meetingResource)
  async accept(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(actionRemarkRequestSchema)) body: ActionRemarkRequest,
  ): Promise<MeetingActionDetailResponse> {
    const incoming = { request, reply, projectId, actionId, ifMatch };
    return this.take({ ...incoming, path: acceptActionRoute.path }, 'accept', body);
  }

  @Route(sendActionBackRoute)
  @RequirePermission('meeting_action:close', meetingResource)
  async sendBack(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(actionNoteRequestSchema)) body: ActionNoteRequest,
  ): Promise<MeetingActionDetailResponse> {
    const incoming = { request, reply, projectId, actionId, ifMatch };
    return this.take({ ...incoming, path: sendActionBackRoute.path }, 'sendBack', body);
  }

  @Route(flagActionRoute)
  @RequirePermission('meeting_action:close', meetingResource)
  async flag(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(actionRemarkRequestSchema)) body: ActionRemarkRequest,
  ): Promise<MeetingActionDetailResponse> {
    const incoming = { request, reply, projectId, actionId, ifMatch };
    return this.take({ ...incoming, path: flagActionRoute.path }, 'flag', body);
  }

  @Route(recordActionCheckRoute)
  @RequirePermission('meeting_action:close', meetingResource)
  async check(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('actionId', idPipe) actionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(actionCheckRequestSchema)) body: ActionCheckRequest,
  ): Promise<MeetingActionDetailResponse> {
    const incoming = { request, reply, projectId, actionId, ifMatch };
    const path = recordActionCheckRoute.path;
    return this.run({ ...incoming, path }, 'check', body, (tx, target, expectedVersion) =>
      this.actions.recordCheck(tx, target, { check: body, expectedVersion }),
    );
  }

  private take(
    incoming: Incoming,
    command: Exclude<MeetingActionCommand, 'check'>,
    body: { readonly note: string | null },
  ): Promise<MeetingActionDetailResponse> {
    return this.run(incoming, command, body, (tx, target, expectedVersion) =>
      this.actions.take(tx, target, { command, expectedVersion, note: body.note }),
    );
  }

  /** Every step of an action: idempotent, versioned, and refused before it is replayed. */
  private async run(
    { request, reply, path, projectId, actionId, ifMatch }: Incoming,
    command: MeetingActionCommand,
    body: object,
    apply: (
      tx: TenantTransaction,
      target: ActionTarget,
      expectedVersion: number,
    ) => Promise<MeetingActionDetailResponse>,
  ): Promise<MeetingActionDetailResponse> {
    const target = { principal: principalOf(request), projectId, actionId };
    const response = await this.commands.runOnAction(
      {
        principal: target.principal,
        projectId,
        routeTemplate: path,
        pathParams: { projectId, actionId },
        headers: request.headers,
        body,
        status: 200,
        committed: 'Meeting action changed',
      },
      // `If-Match` is read inside, so a repeat gets the stored answer.
      (tx) => apply(tx, target, parseIfMatch(ifMatch)),
      (tx) => this.actions.assertMayTake(tx, target, command),
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }
}
