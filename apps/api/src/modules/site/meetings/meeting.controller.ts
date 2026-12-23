import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type AddAgendaItemRequest,
  addAgendaItemRequestSchema,
  addAgendaItemRoute,
  type CancelMeetingRequest,
  cancelMeetingRequestSchema,
  cancelMeetingRoute,
  closeMeetingRoute,
  type CreateMeetingSeriesRequest,
  createMeetingSeriesRequestSchema,
  createMeetingSeriesRoute,
  type EndMeetingSeriesRequest,
  endMeetingSeriesRequestSchema,
  endMeetingSeriesRoute,
  getMeetingRoute,
  issueAgendaRoute,
  type ListMeetingsQuery,
  listMeetingsQuerySchema,
  listMeetingsRoute,
  meetingInvitationRoute,
  type MeetingDetailResponse,
  type MeetingListResponse,
  type MeetingSeriesResponse,
  openMeetingRoute,
  type RecordAttendanceRequest,
  recordAttendanceRequestSchema,
  recordAttendanceRoute,
  type RescheduleMeetingRequest,
  rescheduleMeetingRequestSchema,
  rescheduleMeetingRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { callerOf, principalOf } from '../site-request.js';
import { meetingResource } from '../site.resource.js';
import { invitationIcs } from './invitation-ics.js';
import { MeetingCommands } from './meeting.commands.js';
import { toDetail, toMeeting } from './meeting-view.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MeetingDetail } from './meeting-reader.js';
import { MeetingSeriesService } from './meeting-series.service.js';
import { MeetingService } from './meeting.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

const respond = (reply: FastifyReply, detail: MeetingDetail): MeetingDetailResponse => {
  reply.header('etag', formatRowVersionEtag(detail.meeting.rowVersion));
  return toDetail(detail);
};

interface Target {
  readonly principal: ReturnType<typeof principalOf>;
  readonly projectId: string;
  readonly meetingId: string;
  readonly expectedVersion: number;
}

@Controller()
export class MeetingController {
  constructor(
    @Inject(MeetingService) private readonly meetings: MeetingService,
    @Inject(MeetingSeriesService) private readonly series: MeetingSeriesService,
    @Inject(MeetingCommands) private readonly commands: MeetingCommands,
  ) {}

  @Route(createMeetingSeriesRoute)
  @RequirePermission('meeting:create', meetingResource)
  async createSeries(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createMeetingSeriesRequestSchema))
    body: CreateMeetingSeriesRequest,
  ): Promise<MeetingDetailResponse> {
    const principal = principalOf(request);
    const response = await this.commands.run(
      {
        principal,
        projectId,
        routeTemplate: createMeetingSeriesRoute.path,
        pathParams: { projectId },
        headers: request.headers,
        body,
        status: 201,
        committed: 'Meeting series created',
      },
      (tx) => this.series.createSeries(tx, principal, projectId, body),
      (tx) => this.series.assertMayCreate(tx, projectId, principal.orgId),
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  @Route(endMeetingSeriesRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async endSeries(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('seriesId', idPipe) seriesId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(endMeetingSeriesRequestSchema)) body: EndMeetingSeriesRequest,
  ): Promise<MeetingSeriesResponse> {
    const principal = principalOf(request);
    const response = await this.commands.runOnSeries(
      {
        principal,
        projectId,
        routeTemplate: endMeetingSeriesRoute.path,
        pathParams: { projectId, seriesId },
        headers: request.headers,
        body,
        status: 200,
        committed: 'Meeting series ended',
      },
      // `If-Match` is read inside, so a repeat gets the stored answer.
      (tx) => this.series.end(tx, principal, projectId, seriesId, parseIfMatch(ifMatch), body),
      (tx) => this.series.assertMayEnd(tx, principal, projectId, seriesId),
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }

  @Route(listMeetingsRoute)
  @RequirePermission('meeting:view', meetingResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listMeetingsQuerySchema)) query: ListMeetingsQuery,
  ): Promise<MeetingListResponse> {
    const { items, nextCursor } = await this.meetings.list(callerOf(request), projectId, query);
    return { items: items.map(toMeeting), nextCursor };
  }

  @Route(getMeetingRoute)
  @RequirePermission('meeting:view', meetingResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
  ): Promise<MeetingDetailResponse> {
    return respond(reply, await this.meetings.get(callerOf(request), projectId, meetingId));
  }

  @Route(meetingInvitationRoute)
  @RequirePermission('meeting:view', meetingResource)
  async invitation(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
  ): Promise<string> {
    const detail = await this.meetings.get(callerOf(request), projectId, meetingId);
    const { meeting, series } = detail;
    reply.header('content-type', 'text/calendar; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="invitation.ics"');
    return invitationIcs({
      meetingId: meeting.id,
      version: meeting.rowVersion,
      title: series.titleEn ?? series.titleAr ?? '',
      place: meeting.venueText,
      startsAt: meeting.scheduledAt,
      durationMin: series.durationMin,
      cancelled: meeting.status === 'cancelled',
      changedAt: meeting.updatedAt,
    });
  }

  @Route(addAgendaItemRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async addAgendaItem(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(addAgendaItemRequestSchema)) body: AddAgendaItemRequest,
  ): Promise<MeetingDetailResponse> {
    return this.change(
      request,
      reply,
      addAgendaItemRoute,
      { projectId, meetingId },
      (tx, target) => this.meetings.addAgendaItem(tx, target(), body),
      ifMatch,
    );
  }

  @Route(issueAgendaRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async issueAgenda(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<MeetingDetailResponse> {
    return this.change(
      request,
      reply,
      issueAgendaRoute,
      { projectId, meetingId },
      (tx, target) => this.meetings.issueAgenda(tx, target()),
      ifMatch,
    );
  }

  @Route(openMeetingRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async open(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<MeetingDetailResponse> {
    return this.change(
      request,
      reply,
      openMeetingRoute,
      { projectId, meetingId },
      (tx, target) => this.meetings.open(tx, target()),
      ifMatch,
    );
  }

  /** A PUT: idempotent by method, so it takes no key. */
  @Route(recordAttendanceRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async recordAttendance(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(recordAttendanceRequestSchema)) body: RecordAttendanceRequest,
  ): Promise<MeetingDetailResponse> {
    const detail = await this.meetings.putAttendance(
      {
        principal: principalOf(request),
        projectId,
        meetingId,
        expectedVersion: parseIfMatch(ifMatch),
      },
      body,
    );
    reply.header('etag', formatRowVersionEtag(detail.meeting.rowVersion));
    return toDetail(detail);
  }

  @Route(closeMeetingRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<MeetingDetailResponse> {
    return this.change(
      request,
      reply,
      closeMeetingRoute,
      { projectId, meetingId },
      (tx, target) => this.meetings.close(tx, target()),
      ifMatch,
    );
  }

  @Route(cancelMeetingRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(cancelMeetingRequestSchema)) body: CancelMeetingRequest,
  ): Promise<MeetingDetailResponse> {
    return this.change(
      request,
      reply,
      cancelMeetingRoute,
      { projectId, meetingId },
      (tx, target) => this.meetings.cancel(tx, target(), body),
      ifMatch,
    );
  }

  @Route(rescheduleMeetingRoute)
  @RequirePermission('meeting:edit', meetingResource)
  async reschedule(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(rescheduleMeetingRequestSchema)) body: RescheduleMeetingRequest,
  ): Promise<MeetingDetailResponse> {
    return this.change(
      request,
      reply,
      rescheduleMeetingRoute,
      { projectId, meetingId },
      (tx, target) => this.meetings.reschedule(tx, target(), body),
      ifMatch,
    );
  }

  /** One command on one meeting. `If-Match` is read inside, so a repeat gets the stored answer. */
  private async change(
    request: FastifyRequest,
    reply: FastifyReply,
    route: { readonly path: string },
    ids: { readonly projectId: string; readonly meetingId: string },
    work: (tx: TenantTransaction, target: () => Target) => Promise<MeetingDetail>,
    ifMatch: string | undefined,
  ): Promise<MeetingDetailResponse> {
    const principal = principalOf(request);
    const target = (): Target => ({ principal, ...ids, expectedVersion: parseIfMatch(ifMatch) });
    const response = await this.commands.run(
      {
        principal,
        projectId: ids.projectId,
        routeTemplate: route.path,
        pathParams: ids,
        headers: request.headers,
        body: request.body ?? null,
        status: 200,
      },
      (tx) => work(tx, target),
      (tx) => this.meetings.assertMayChange(tx, principal, ids.projectId, ids.meetingId),
    );
    void reply.status(response.status).headers(response.headers);
    return response.body;
  }
}
