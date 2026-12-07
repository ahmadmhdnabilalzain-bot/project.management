import { Body, Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../platform/authz/index.js';
import { getRawBody } from '../../platform/http/raw-body.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ingestRoute, quarantineIngestRoute } from './attendance-device.contract.js';
import { DeviceAuthenticationError, IngestRateLimitedError } from './attendance-device.errors.js';
import { AttendanceIngestService, type IngestRoute } from './attendance-ingest.service.js';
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
    // Validation happens in the service, after the signature: the digest covers the bytes as sent.
    @Body() body: unknown,
  ): Promise<IngestResponse> {
    return this.handle('ingest', request, reply, body);
  }

  @Route(quarantineIngestRoute)
  @Public()
  @HttpCode(200)
  quarantine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ): Promise<IngestResponse> {
    return this.handle('quarantine', request, reply, body);
  }

  private async handle(
    route: IngestRoute,
    request: FastifyRequest,
    reply: FastifyReply,
    body: unknown,
  ): Promise<IngestResponse> {
    const rawBody = getRawBody(request);
    if (rawBody === null) {
      throw new DeviceAuthenticationError('no_body');
    }
    try {
      return await this.service.ingest({
        route,
        headers: request.headers,
        body,
        rawBody,
        sourceAddress: request.ip,
      });
    } catch (error) {
      if (error instanceof IngestRateLimitedError) {
        reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }
}
