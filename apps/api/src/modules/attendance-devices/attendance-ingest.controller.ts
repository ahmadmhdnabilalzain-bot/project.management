import { Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../platform/authz/index.js';
import { getRawBody } from '../../platform/http/raw-body.js';
import { Route } from '../../platform/http/route.decorator.js';
import {
  heartbeatRoute,
  ingestRoute,
  quarantineIngestRoute,
} from './attendance-device.contract.js';
import { DeviceAuthenticationError, IngestRateLimitedError } from './attendance-device.errors.js';
import {
  AttendanceIngestService,
  type IngestRequest,
  type IngestRoute,
} from './attendance-ingest.service.js';
import type { HeartbeatResponse } from './device-heartbeat.js';
import type { IngestResponse } from './ingest.schema.js';

/**
 * The device endpoints. `@Public()` only means "no user session": the service authenticates every
 * request by the device's HMAC, so an unsigned request never reaches the database.
 */
@Controller()
export class AttendanceIngestController {
  constructor(@Inject(AttendanceIngestService) private readonly service: AttendanceIngestService) {}

  @Route(ingestRoute)
  @Public()
  @HttpCode(200)
  ingest(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IngestResponse> {
    return this.handle('ingest', request, reply);
  }

  @Route(quarantineIngestRoute)
  @Public()
  @HttpCode(200)
  quarantine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IngestResponse> {
    return this.handle('quarantine', request, reply);
  }

  @Route(heartbeatRoute)
  @Public()
  @HttpCode(200)
  heartbeat(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<HeartbeatResponse> {
    return this.answer(request, reply, (signed) => this.service.heartbeat(signed));
  }

  private handle(
    route: IngestRoute,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<IngestResponse> {
    return this.answer(request, reply, (signed) => this.service.ingest({ route, ...signed }));
  }

  private async answer<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    take: (signed: Omit<IngestRequest, 'route'>) => Promise<T>,
  ): Promise<T> {
    const rawBody = getRawBody(request);
    if (rawBody === null) {
      throw new DeviceAuthenticationError('no_body');
    }
    try {
      return await take({ headers: request.headers, rawBody, sourceAddress: request.ip });
    } catch (error) {
      if (error instanceof IngestRateLimitedError) {
        reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }
}
