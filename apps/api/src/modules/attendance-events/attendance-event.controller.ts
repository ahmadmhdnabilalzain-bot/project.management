import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { AttendanceEntryService, entryScope } from './attendance-entry.service.js';
import {
  type AttendanceEvent,
  type AttendanceEventList,
  COSIGN_PATH,
  type CosignRequest,
  cosignEntryRoute,
  cosignRequestSchema,
  EVENTS_PATH,
  type ListEventsQuery,
  listEventsQuerySchema,
  listEventsRoute,
  type RecordEntryRequest,
  recordEntryRequestSchema,
  recordEntryRoute,
  REVIEW_QUEUE_PATH,
  type ReviewQueueQuery,
  reviewQueueQuerySchema,
  reviewQueueRoute,
} from './attendance-event.contract.js';
import { listAttendanceEvents, listWaitingEntries } from './attendance-event.list.js';
import { attendanceEntryResource, attendanceEventsResource } from './attendance-event.resource.js';

const uuidPipe = new ZodValidationPipe(z.uuid());

interface EntryCommand {
  readonly principal: RequestPrincipal;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly status: 200 | 201;
  /** Logged once the command has committed. */
  readonly done: string;
}

/** HTTP transport of attendance events. A device's are made by its ingest, never here. */
@Controller()
export class AttendanceEventController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(AttendanceEntryService) private readonly entries: AttendanceEntryService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @InjectPinoLogger(AttendanceEventController.name) private readonly logger: PinoLogger,
  ) {}

  @Route(listEventsRoute)
  @RequirePermission('attendance_event:view', attendanceEventsResource)
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(new ZodValidationPipe(listEventsQuerySchema)) query: ListEventsQuery,
  ): Promise<AttendanceEventList> {
    const page = await listAttendanceEvents(
      this.database,
      this.cursors,
      principal,
      projectId,
      query,
    );
    if (page.nextCursor !== null) {
      reply.header(
        'link',
        nextLink(EVENTS_PATH.replace('{projectId}', projectId), {
          limit: String(query.limit),
          cursor: page.nextCursor,
          ...(query.day === undefined ? {} : { day: query.day }),
        }),
      );
    }
    return { data: page.items, page: { limit: query.limit, nextCursor: page.nextCursor } };
  }

  @Route(reviewQueueRoute)
  @RequirePermission('attendance_review:view', attendanceEventsResource)
  async queue(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(new ZodValidationPipe(reviewQueueQuerySchema)) query: ReviewQueueQuery,
  ): Promise<AttendanceEventList> {
    const page = await listWaitingEntries(this.database, this.cursors, principal, projectId, query);
    if (page.nextCursor !== null) {
      reply.header(
        'link',
        nextLink(REVIEW_QUEUE_PATH.replace('{projectId}', projectId), {
          limit: String(query.limit),
          cursor: page.nextCursor,
        }),
      );
    }
    return { data: page.items, page: { limit: query.limit, nextCursor: page.nextCursor } };
  }

  @Route(recordEntryRoute)
  @RequirePermission('attendance_event:create', attendanceEventsResource)
  record(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Body(new ZodValidationPipe(recordEntryRequestSchema)) body: RecordEntryRequest,
  ): Promise<AttendanceEvent> {
    const command: EntryCommand = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: EVENTS_PATH,
      pathParams: {},
      status: 201,
      done: 'Attendance entry typed by hand',
    };
    return this.once(command, (tx) => this.entries.recordIn(tx, principal, projectId, body));
  }

  @Route(cosignEntryRoute)
  @RequirePermission('attendance_event:approve', attendanceEntryResource)
  cosign(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('eventId', uuidPipe) eventId: string,
    @Body(new ZodValidationPipe(cosignRequestSchema)) body: CosignRequest,
  ): Promise<AttendanceEvent> {
    const command: EntryCommand = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: COSIGN_PATH,
      pathParams: { eventId },
      status: 200,
      done: 'Attendance entry decided',
    };
    return this.once(command, (tx) =>
      this.entries.cosignIn(tx, principal, projectId, eventId, body),
    );
  }

  /**
   * Runs a command at most once per `Idempotency-Key`, in the holder's own scope. The stored answer
   * is read again on a replay, so the idempotency store never holds a name.
   */
  private async once(
    command: EntryCommand,
    work: (tx: TenantTransaction) => Promise<AttendanceEvent>,
  ): Promise<AttendanceEvent> {
    const { principal, request, reply, projectId } = command;
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: command.routeTemplate,
          pathParams: { ...command.pathParams, projectId },
          body: request.body,
        }),
        projectId,
        scope: entryScope(principal, projectId),
      },
      async (tx) => {
        const event = await work(tx);
        return {
          status: command.status,
          headers: { 'content-type': 'application/json' },
          // Never the person: the store is not private to the holder.
          body: { ...event, person: null },
        };
      },
    );
    const stored = result.response.body as AttendanceEvent;
    if (result.replayed) {
      reply.header('idempotent-replayed', 'true');
    } else {
      this.logger.info(
        { projectId, eventId: stored.id, actorUserId: principal.userId },
        command.done,
      );
    }
    reply.status(result.response.status).headers(result.response.headers);
    return this.entries.withPerson(principal, projectId, stored);
  }
}
