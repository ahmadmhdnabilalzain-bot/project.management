import { Controller, Inject, Param, Query, Req } from '@nestjs/common';
import {
  type DefaultDashboard,
  getDefaultDashboardRoute,
  getWidgetDataRoute,
  type WidgetData,
  type WidgetDataQuery,
  widgetDataQuerySchema,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import {
  getRequestScope,
  RequirePermission,
  type RequestPrincipal,
} from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { DashboardQueryService } from './dashboard-query.service.js';
import { dashboardResource } from './dashboard.resource.js';

const projectIdPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class DashboardsController {
  constructor(@Inject(DashboardQueryService) private readonly dashboards: DashboardQueryService) {}

  @Route(getDefaultDashboardRoute)
  @RequirePermission('dashboard:view', dashboardResource)
  dashboard(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', projectIdPipe) projectId: string,
  ): DefaultDashboard {
    return this.dashboards.dashboard(principal, projectId);
  }

  /** Any other id than a widget of the caller's, malformed ones too, is "not found". */
  @Route(getWidgetDataRoute)
  @RequirePermission('dashboard:view', dashboardResource)
  widget(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', projectIdPipe) projectId: string,
    @Param('widgetId') widgetId: string,
    @Query(new ZodValidationPipe(widgetDataQuerySchema)) query: WidgetDataQuery,
    @Req() request: FastifyRequest,
  ): Promise<WidgetData> {
    const participantId = getRequestScope(request)?.participantId;
    return this.dashboards.widget({ principal, participantId }, projectId, widgetId, query);
  }
}
