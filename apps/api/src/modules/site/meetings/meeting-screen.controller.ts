import { Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  getMeetingRoute,
  type ListMeetingsQuery,
  listMeetingsQuerySchema,
  listMeetingsRoute,
  meetingChoicesRoute,
  type MeetingChoicesResponse,
  type MeetingListResponse,
  type MeetingPageResponse,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { principalOf } from '../site-request.js';
import { meetingResource } from '../site.resource.js';
import { MeetingScreenService } from './meeting-screen.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** The reads behind the meeting screens. The commands are on `MeetingController`. */
@Controller()
export class MeetingScreenController {
  constructor(@Inject(MeetingScreenService) private readonly screens: MeetingScreenService) {}

  @Route(meetingChoicesRoute)
  @RequirePermission('meeting:create', meetingResource)
  async choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<MeetingChoicesResponse> {
    return this.screens.choices(principalOf(request), projectId);
  }

  @Route(listMeetingsRoute)
  @RequirePermission('meeting:view', meetingResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listMeetingsQuerySchema)) query: ListMeetingsQuery,
  ): Promise<MeetingListResponse> {
    return this.screens.list(principalOf(request), projectId, query);
  }

  @Route(getMeetingRoute)
  @RequirePermission('meeting:view', meetingResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('meetingId', idPipe) meetingId: string,
  ): Promise<MeetingPageResponse> {
    const page = await this.screens.page(principalOf(request), projectId, meetingId);
    reply.header('etag', formatRowVersionEtag(page.rowVersion));
    return page;
  }
}
