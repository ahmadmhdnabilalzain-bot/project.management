import { Controller, Inject, Param, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  type AttendanceEventList,
  EVENTS_PATH,
  type ListEventsQuery,
  listEventsQuerySchema,
  listEventsRoute,
} from './attendance-event.contract.js';
import { listAttendanceEvents } from './attendance-event.list.js';
import { attendanceEventsResource } from './attendance-event.resource.js';

/** HTTP transport of attendance events: read only. Events are made by the ingest of a device. */
@Controller()
export class AttendanceEventController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Route(listEventsRoute)
  @RequirePermission('attendance_event:view', attendanceEventsResource)
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Query(new ZodValidationPipe(listEventsQuerySchema)) query: ListEventsQuery,
  ): Promise<AttendanceEventList> {
    const page = await listAttendanceEvents(this.database, principal, projectId, query);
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
}
