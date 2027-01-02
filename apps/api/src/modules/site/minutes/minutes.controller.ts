import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  addMinutesCommentRequestSchema,
  addMinutesCommentRoute,
  type AddMinutesCommentRequest,
  resolveMinutesCommentRequestSchema,
  resolveMinutesCommentRoute,
  type ResolveMinutesCommentRequest,
  getLatestMinutesRoute,
  getMeetingMinutesRoute,
  getMinutesRoute,
  type GiveMinutesCopyRequest,
  giveMinutesCopyRequestSchema,
  giveMinutesCopyRoute,
  issueMinutesRoute,
  type IssuedMinutesResponse,
  type LatestMinutesResponse,
  type MeetingMinutesResponse,
  type PutMinutesDraftRequest,
  putMinutesDraftRequestSchema,
  putMinutesDraftRoute,
  startMinutesRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, type PrincipalRequest } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { MeetingCommands } from '../meetings/meeting.commands.js';
import { principalOf } from '../site-request.js';
import { meetingResource } from '../site.resource.js';
import { MinutesComments } from './comments/comments.service.js';
import { MinutesService, type MinutesTarget } from './minutes.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** The draft's version is the one `If-Match` takes; a page without a draft has none. */
const tag = (reply: FastifyReply, page: MeetingMinutesResponse): void => {
  if (page.draft) void reply.header('etag', formatRowVersionEtag(page.draft.rowVersion));
};

@Controller()
export class MinutesController {
  constructor(
    @Inject(MinutesService) private readonly minutes: MinutesService,
    @Inject(MeetingCommands) private readonly commands: MeetingCommands,
    @Inject(MinutesComments) private readonly comments: MinutesComments,
  ) {}

  @Route(addMinutesCommentRoute)
  @RequirePermission('minutes:comment', meetingResource)
  async addComment(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('minutesId', idPipe) minutesId: string,
    @Body(new ZodValidationPipe(addMinutesCommentRequestSchema)) body: AddMinutesCommentRequest,
  ): Promise<IssuedMinutesResponse> {
    const principal = principalOf(request);
    const response = await this.commands.runOnMinutes(
      {
        principal,
        projectId,
        routeTemplate: addMinutesCommentRoute.path,
        pathParams: { projectId, minutesId },
        headers: request.headers,
        body,
        status: 201,
        committed: 'Comment on minutes made',
      },
      (tx) => this.comments.add(tx, principal, projectId, minutesId, body),
      (tx) => this.comments.assertMayAdd(tx, principal, projectId, minutesId),
      { read: () => this.minutes.byId(principal, projectId, minutesId) },
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  /** No key: a repeat finds the comment answered and is refused. */
  @Route(resolveMinutesCommentRoute)
  @RequirePermission('minutes:issue', meetingResource)
  async resolveComment(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('commentId', idPipe) commentId: string,
    @Body(new ZodValidationPipe(resolveMinutesCommentRequestSchema))
    body: ResolveMinutesCommentRequest,
  ): Promise<IssuedMinutesResponse> {
    const principal = principalOf(request);
    const minutesId = await this.comments.resolve(principal, projectId, commentId, body);
    return this.minutes.byId(principal, projectId, minutesId);
  }

  @Route(getMeetingMinutesRoute)
  @RequirePermission('minutes:view', meetingResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
  ): Promise<MeetingMinutesResponse> {
    const page = await this.minutes.page(principalOf(request), projectId, meetingId);
    tag(reply, page);
    return page;
  }

  @Route(getLatestMinutesRoute)
  @RequirePermission('minutes:view', meetingResource)
  async latest(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<LatestMinutesResponse> {
    return this.minutes.latest(principalOf(request), projectId);
  }

  @Route(getMinutesRoute)
  @RequirePermission('minutes:view', meetingResource)
  async byId(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('minutesId', idPipe) minutesId: string,
  ): Promise<IssuedMinutesResponse> {
    return this.minutes.byId(principalOf(request), projectId, minutesId);
  }

  @Route(startMinutesRoute)
  @RequirePermission('minutes:create', meetingResource)
  async start(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
  ): Promise<MeetingMinutesResponse> {
    const target = { principal: principalOf(request), projectId, meetingId };
    const response = await this.commands.runOnMinutes(
      {
        principal: target.principal,
        projectId,
        routeTemplate: startMinutesRoute.path,
        pathParams: { projectId, meetingId },
        headers: request.headers,
        body: {},
        status: 201,
        committed: 'Minutes started',
      },
      (tx) => this.minutes.start(tx, target),
      (tx) => this.minutes.assertMayChange(tx, target),
      this.pageAfter(target),
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  @Route(putMinutesDraftRoute)
  @RequirePermission('minutes:create', meetingResource)
  async put(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putMinutesDraftRequestSchema)) body: PutMinutesDraftRequest,
  ): Promise<MeetingMinutesResponse> {
    const target = { principal: principalOf(request), projectId, meetingId };
    const page = await this.minutes.put(target, parseIfMatch(ifMatch), body);
    tag(reply, page);
    return page;
  }

  @Route(giveMinutesCopyRoute)
  @RequirePermission('minutes:issue', meetingResource)
  async giveCopy(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('minutesId', idPipe) minutesId: string,
    @Body(new ZodValidationPipe(giveMinutesCopyRequestSchema)) body: GiveMinutesCopyRequest,
  ): Promise<IssuedMinutesResponse> {
    const principal = principalOf(request);
    const response = await this.commands.runOnMinutes(
      {
        principal,
        projectId,
        routeTemplate: giveMinutesCopyRoute.path,
        pathParams: { projectId, minutesId },
        headers: request.headers,
        body,
        status: 200,
        committed: 'Copy of minutes given',
      },
      (tx) => this.minutes.giveCopy(tx, principal, projectId, minutesId, body.organisationId),
      (tx) => this.minutes.assertMayGiveCopy(tx, principal, projectId, minutesId),
      { read: () => this.minutes.byId(principal, projectId, minutesId) },
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  @Route(issueMinutesRoute)
  @RequirePermission('minutes:issue', meetingResource)
  async issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<MeetingMinutesResponse> {
    const target = {
      principal: principalOf(request),
      projectId,
      meetingId,
      participantId: (request as PrincipalRequest).scope?.participantId ?? '',
    };
    const response = await this.commands.runOnMinutes(
      {
        principal: target.principal,
        projectId,
        routeTemplate: issueMinutesRoute.path,
        pathParams: { projectId, meetingId },
        headers: request.headers,
        body: {},
        status: 200,
        committed: 'Minutes issued',
      },
      // `If-Match` is read inside, so a repeat gets the stored answer.
      (tx) => this.minutes.issue(tx, target, parseIfMatch(ifMatch)),
      (tx) => this.minutes.assertMayChange(tx, target),
      this.pageAfter(target),
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  /** The page of the meeting's minutes as the caller sees it once a command has committed. */
  private pageAfter({ principal, projectId, meetingId }: MinutesTarget) {
    return {
      read: () => this.minutes.page(principal, projectId, meetingId),
      versionOf: (page: MeetingMinutesResponse) => page.draft?.rowVersion,
    };
  }
}
