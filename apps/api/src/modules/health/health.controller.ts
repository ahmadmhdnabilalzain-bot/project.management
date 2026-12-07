import { Controller, Inject, Res } from '@nestjs/common';
import {
  type HealthResponse,
  livenessRoute,
  type ReadinessResponse,
  readinessRoute,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { Public } from '../../platform/authz/public.decorator.js';
import { Route } from '../../platform/http/route.decorator.js';
import { HealthService } from './health.service.js';

/** Liveness and readiness are public by design: orchestrators probe them without a session. */
@Controller()
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Public()
  @Route(livenessRoute)
  getHealth(): HealthResponse {
    return this.health.liveness();
  }

  @Public()
  @Route(readinessRoute)
  async getReady(@Res({ passthrough: true }) reply: FastifyReply): Promise<ReadinessResponse> {
    const readiness = await this.health.readiness();
    if (readiness.status === 'not_ready') {
      void reply.status(503);
    }
    return readiness;
  }
}
