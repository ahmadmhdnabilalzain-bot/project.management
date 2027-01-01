import { Controller, Inject, Res } from '@nestjs/common';
import {
  type HealthDetailsResponse,
  healthDetailsRoute,
  type HealthResponse,
  livenessRoute,
  type ReadinessResponse,
  readinessRoute,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { Public } from '../../platform/authz/public.decorator.js';
import {
  RequirePermission,
  type ResourceResolver,
} from '../../platform/authz/require-permission.decorator.js';
import { CompanyRoute } from '../../platform/authz/company-route.decorator.js';
import { getRequestPrincipal } from '../../platform/authz/request-principal.js';
import { Route } from '../../platform/http/route.decorator.js';
import { HealthService } from './health.service.js';

/**
 * The record a tenant-wide permission is checked against: the caller's own tenant, as held by the
 * company they act for, because a company role acts on records of that company only.
 */
const callersOwnTenant: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  return (
    principal && {
      tenantId: principal.tenantId,
      id: principal.tenantId,
      ownerOrgId: principal.orgId,
    }
  );
};

/**
 * Liveness and readiness are public by design: orchestrators probe them without a session. What is
 * installed is not: `/health/details` needs an administrator.
 */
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

  // No project in the path: the administrator's role is held in the company (RULINGS 15).
  @CompanyRoute({ hideRefusals: true })
  @RequirePermission('tenant:admin', callersOwnTenant)
  @Route(healthDetailsRoute)
  getHealthDetails(): HealthDetailsResponse {
    return this.health.details();
  }
}
