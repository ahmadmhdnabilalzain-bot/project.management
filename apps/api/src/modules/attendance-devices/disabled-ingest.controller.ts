import { Controller, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../platform/authz/public.decorator.js';
import { getRawBody } from '../../platform/http/raw-body.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ModuleDisabledError } from '../../platform/modules/module-disabled.error.js';
import {
  heartbeatRoute,
  ingestRoute,
  quarantineIngestRoute,
} from './attendance-device.contract.js';
import { IngestRateLimitedError } from './attendance-device.errors.js';
import { DisabledIngestService } from './disabled-ingest.service.js';

/** How long a device waits before it tries a switched-off installation again. */
export const DISABLED_INGEST_RETRY_AFTER_SECONDS = 3_600;

@Controller()
export class DisabledIngestController {
  constructor(@Inject(DisabledIngestService) private readonly service: DisabledIngestService) {}

  @Route(ingestRoute)
  @Public()
  ingest(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.refuse(request, reply);
  }

  @Route(quarantineIngestRoute)
  @Public()
  quarantine(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.refuse(request, reply);
  }

  @Route(heartbeatRoute)
  @Public()
  heartbeat(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.refuse(request, reply);
  }

  private async refuse(request: FastifyRequest, reply: FastifyReply): Promise<never> {
    const rawBody = getRawBody(request);
    if (rawBody === null) {
      throw new ModuleDisabledError();
    }
    try {
      return await this.service.refuse({
        headers: request.headers,
        rawBody,
        sourceAddress: request.ip,
      });
    } catch (error) {
      if (error instanceof IngestRateLimitedError) {
        reply.header('retry-after', String(error.retryAfterSeconds));
      } else if (error instanceof ModuleDisabledError && error.status === 503) {
        reply.header('retry-after', String(DISABLED_INGEST_RETRY_AFTER_SECONDS));
      }
      throw error;
    }
  }
}
