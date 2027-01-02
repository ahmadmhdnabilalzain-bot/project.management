import { Controller, Inject, Param, Req } from '@nestjs/common';
import { listSubmittalSubcontractorsRoute, type SubmittalSubcontractorList } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { SubcontractorChoices } from './subcontractor-choices.js';
import { contextOf } from './submittal.controller.js';
import { submittalRouteResource } from './submittal.resource.js';

@Controller()
export class SubcontractorController {
  constructor(@Inject(SubcontractorChoices) private readonly choices: SubcontractorChoices) {}

  // As for work packages: whoever may edit a submittal may also create one.
  @Route(listSubmittalSubcontractorsRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
  ): Promise<SubmittalSubcontractorList> {
    return this.choices.list(contextOf(request, projectId).caller, projectId);
  }
}
