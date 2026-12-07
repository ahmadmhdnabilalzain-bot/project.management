import { Controller, Inject, Res } from '@nestjs/common';
import {
  type HealthResponse,
  livenessRoute,
  type ReadinessResponse,
  readinessRoute,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { Route } from '../../platform/http/route.decorator.js';
import { HealthService } from './health.service.js';

@Controller()
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Route(livenessRoute)
  getHealth(): HealthResponse {
    return this.health.liveness();
  }

  @Route(readinessRoute)
  async getReady(@Res({ passthrough: true }) reply: FastifyReply): Promise<ReadinessResponse> {
    const readiness = await this.health.readiness();
    if (readiness.status === 'not_ready') {
      void reply.status(503);
    }
    return readiness;
  }
}
