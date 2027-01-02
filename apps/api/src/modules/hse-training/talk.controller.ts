import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { TalkService } from './talk.service.js';
import { runOnce } from './training.command.js';
import {
  closeTalkRoute,
  createTalkRequestSchema,
  type CreateTalkRequest,
  createTalkRoute,
  createTopicRequestSchema,
  type CreateTopicRequest,
  createTopicRoute,
  listAttendanceRoute,
  listQuerySchema,
  type ListQuery,
  listTalksRoute,
  listTopicsRoute,
  recordAttendanceRequestSchema,
  type RecordAttendanceRequest,
  recordAttendanceRoute,
  TALK_ATTENDANCE_PATH,
  TALK_CLOSE_PATH,
  TALKS_PATH,
  TOPICS_PATH,
  uuidParamSchema,
} from './training.contract.js';
import { ownProjectResource, talkResource } from './training.resource.js';
import { type Page } from './training.shared.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const query = new ZodValidationPipe(listQuerySchema);
const paged = <T>(page: Page<T>, limit: number) => ({
  data: [...page.items],
  page: { limit, nextCursor: page.nextCursor },
});

@Controller()
export class TalkController {
  constructor(
    @Inject(TalkService) private readonly service: TalkService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listTopicsRoute)
  @RequirePermission('tbt:view', ownProjectResource)
  async topics(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuid) projectId: string,
    @Query(query) page: ListQuery,
  ) {
    return paged(await this.service.listTopics(principal, projectId, page), page.limit);
  }

  @Route(createTopicRoute)
  @RequirePermission('tbt:create', ownProjectResource)
  createTopic(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Body(new ZodValidationPipe(createTopicRequestSchema)) body: CreateTopicRequest,
  ) {
    const command = { principal, request, reply, projectId, pathParams: {} };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: TOPICS_PATH, status: 201 },
      (tx) => this.service.createTopicIn(tx, principal, body),
    );
  }

  @Route(listTalksRoute)
  @RequirePermission('tbt:view', ownProjectResource)
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuid) projectId: string,
    @Query(query) page: ListQuery,
  ) {
    return paged(await this.service.list(principal, projectId, page), page.limit);
  }

  @Route(createTalkRoute)
  @RequirePermission('tbt:create', ownProjectResource)
  create(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Body(new ZodValidationPipe(createTalkRequestSchema)) body: CreateTalkRequest,
  ) {
    const command = { principal, request, reply, projectId, pathParams: {} };
    return runOnce(this.idempotency, { ...command, routeTemplate: TALKS_PATH, status: 201 }, (tx) =>
      this.service.createIn(tx, principal, projectId, body),
    );
  }

  @Route(recordAttendanceRoute)
  @RequirePermission('tbt:record_attendance', talkResource)
  record(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
    @Body(new ZodValidationPipe(recordAttendanceRequestSchema)) body: RecordAttendanceRequest,
  ) {
    const command = { principal, request, reply, projectId, pathParams: { sessionId } };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: TALK_ATTENDANCE_PATH, status: 200 },
      (tx) => this.service.recordAttendanceIn(tx, principal, projectId, sessionId, body),
    );
  }

  @Route(listAttendanceRoute)
  @RequirePermission('tbt:view_attendance', ownProjectResource)
  async attendance(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
    @Query(query) page: ListQuery,
  ) {
    const rows = await this.service.listAttendance(principal, projectId, sessionId, page);
    return paged(rows, page.limit);
  }

  @Route(closeTalkRoute)
  @RequirePermission('tbt:edit', talkResource)
  close(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
  ) {
    const command = { principal, request, reply, projectId, pathParams: { sessionId } };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: TALK_CLOSE_PATH, status: 200 },
      (tx) => this.service.closeIn(tx, principal, projectId, sessionId),
    );
  }
}
