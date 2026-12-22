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
  getMeetingRoute,
  issueAgendaRoute,
  type ListMeetingsQuery,
  listMeetingsQuerySchema,
  listMeetingsRoute,
  meetingInvitationRoute,
  type MeetingDetailResponse,
  type MeetingListResponse,
  type MeetingResponse,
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
import type { MeetingRow } from './meeting.repository.js';
import type { MeetingDetail } from './meeting-reader.js';
import { MeetingSeriesService } from './meeting-series.service.js';
import { MeetingService } from './meeting.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

const toMeeting = (meeting: MeetingRow): MeetingResponse => ({
  id: meeting.id,
  seriesId: meeting.seriesId,
  ref: meeting.ref,
  sequenceNo: meeting.sequenceNo,
  date: meeting.occurrenceDate,
  scheduledAt: meeting.scheduledAt.toISOString(),
  status: meeting.status as MeetingResponse['status'],
  needsMove: meeting.needsMove,
  cancelReason: meeting.cancelReason,
  venueText: meeting.venueText,
  onlineLink: meeting.onlineLink,
  chairOrganisationId: meeting.ownerOrgId,
  rowVersion: meeting.rowVersion,
});

const toDetail = (detail: MeetingDetail): MeetingDetailResponse => ({
  ...toMeeting(detail.meeting),
  titleEn: detail.series.titleEn,
  titleAr: detail.series.titleAr,
  agenda: detail.agenda.map(({ id, seq, titleEn, titleAr, timeMin }) => ({
    id,
    seq,
    titleEn,
    titleAr,
    timeMin,
  })),
  attendees: detail.attendees.map(({ id, organisationId, userId, roleLabel, attendance }) => ({
    id,
    organisationId,
    userId,
    roleLabel,
    attendance: attendance as MeetingDetailResponse['attendees'][number]['attendance'],
  })),
});

const respond = (reply: FastifyReply, detail: MeetingDetail): MeetingDetailResponse => {
  reply.header('etag', formatRowVersionEtag(detail.meeting.rowVersion));
  return toDetail(detail);
};

const command = (
  request: FastifyRequest,
  projectId: string,
  meetingId: string,
  ifMatch: string | undefined,
) => ({
  principal: principalOf(request),
  projectId,
  meetingId,
  expectedVersion: parseIfMatch(ifMatch),
});

@Controller()
export class MeetingController {
  constructor(
    @Inject(MeetingService) private readonly meetings: MeetingService,
    @Inject(MeetingSeriesService) private readonly series: MeetingSeriesService,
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
    const detail = await this.series.createSeries(principalOf(request), projectId, body);
    return respond(reply, detail);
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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.addAgendaItem(target, body));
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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.issueAgenda(target));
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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.open(target));
  }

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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.recordAttendance(target, body));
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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.close(target));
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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.cancel(target, body));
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
    const target = command(request, projectId, meetingId, ifMatch);
    return respond(reply, await this.meetings.reschedule(target, body));
  }
}
