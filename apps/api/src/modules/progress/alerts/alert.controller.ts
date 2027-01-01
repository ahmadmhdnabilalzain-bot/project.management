import { Controller, Inject, Param, Req } from '@nestjs/common';
import { listProgressAlertsRoute, type ProgressAlertList } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { principalOf } from '../plan-http.js';
import { leafVisibilityOf, nodeListResource } from '../progress.resource.js';
import { AlertReadService } from './alert-read.service.js';

@Controller()
export class AlertController {
  constructor(@Inject(AlertReadService) private readonly service: AlertReadService) {}

  @Route(listProgressAlertsRoute)
  @RequirePermission('progress:view', nodeListResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
  ): Promise<ProgressAlertList> {
    return this.service.list(principalOf(request), projectId, leafVisibilityOf(request));
  }
}
