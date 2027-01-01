import { Controller, Inject, Param, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { attendanceEventsResource } from '../attendance-events/attendance-event.resource.js';
import {
  type Absent,
  absentRoute,
  type DayQuery,
  dayQuerySchema,
  type Late,
  lateRoute,
  type Manpower,
  manpowerRoute,
  type Muster,
  musterRoute,
  type Presence,
  PRESENCE_PATH,
  type PresenceQuery,
  presenceQuerySchema,
  presenceRoute,
} from './presence.contract.js';
import { PresenceReads } from './presence.read.js';

const uuidPipe = new ZodValidationPipe(z.uuid());
const dayPipe = new ZodValidationPipe(dayQuerySchema);
const PERMISSION = 'attendance_event:view';

/**
 * HTTP transport of presence. Only contractor-side roles hold the permission, and row security
 * then limits every answer to the caller's own organisation.
 */
@Controller()
export class PresenceController {
  constructor(@Inject(PresenceReads) private readonly reads: PresenceReads) {}

  @Route(presenceRoute)
  @RequirePermission(PERMISSION, attendanceEventsResource)
  async presence(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(new ZodValidationPipe(presenceQuerySchema)) query: PresenceQuery,
  ): Promise<Presence> {
    const answer = await this.reads.presence(principal, projectId, query);
    const { nextCursor } = answer.page;
    if (nextCursor !== null) {
      reply.header(
        'link',
        nextLink(PRESENCE_PATH.replace('{projectId}', projectId), {
          limit: String(query.limit),
          cursor: nextCursor,
        }),
      );
    }
    return answer;
  }

  @Route(musterRoute)
  @RequirePermission(PERMISSION, attendanceEventsResource)
  muster(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
  ): Promise<Muster> {
    return this.reads.muster(principal, projectId);
  }

  @Route(lateRoute)
  @RequirePermission(PERMISSION, attendanceEventsResource)
  late(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(dayPipe) query: DayQuery,
  ): Promise<Late> {
    return this.reads.late(principal, projectId, query.day);
  }

  @Route(absentRoute)
  @RequirePermission(PERMISSION, attendanceEventsResource)
  absent(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(dayPipe) query: DayQuery,
  ): Promise<Absent> {
    return this.reads.absent(principal, projectId, query.day);
  }

  @Route(manpowerRoute)
  @RequirePermission(PERMISSION, attendanceEventsResource)
  manpower(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(dayPipe) query: DayQuery,
  ): Promise<Manpower> {
    return this.reads.manpower(principal, projectId, query.day);
  }
}
