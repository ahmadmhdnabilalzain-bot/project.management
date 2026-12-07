import { Body, Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { IngestRateLimitedError } from './attendance-device.errors.js';
import { ingestRoute } from './attendance-device.contract.js';
import { AttendanceIngestService } from './attendance-ingest.service.js';
import type { IngestResponse } from './ingest.schema.js';

/**
 * The device endpoint. `@Public()` only means "no user session": the service authenticates the
 * device by its HMAC, so an unsigned request never reaches the database.
 */
@Controller()
export class AttendanceIngestController {
  constructor(@Inject(AttendanceIngestService) private readonly service: AttendanceIngestService) {}

  @Route(ingestRoute)
  @Public()
  @HttpCode(200)
  async ingest(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    // Validation happens in the service, after the signature: the digest covers the body as sent.
    @Body() body: unknown,
  ): Promise<IngestResponse> {
    try {
      return await this.service.ingest({
        headers: request.headers,
        body,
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
