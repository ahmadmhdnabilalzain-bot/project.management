import { Controller, Inject, Param, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  listDefinitionsQuerySchema,
  type ListDefinitionsQuery,
} from './form-definition.contract.js';
import { projectFormsResource } from './form-template.resource.js';
import { type FormVersionResponse, versionIdParamSchema } from './form-version.contract.js';
import {
  getProjectFormRoute,
  listProjectFormsRoute,
  type ProjectFormListResponse,
  projectIdParamSchema,
} from './project-form.contract.js';
import { ProjectFormService } from './project-form.service.js';
import { actorOf } from './request-actor.js';

/** HTTP transport for the forms of one project. */
@Controller()
export class ProjectFormController {
  constructor(@Inject(ProjectFormService) private readonly forms: ProjectFormService) {}

  @Route(listProjectFormsRoute)
  @RequirePermission('form_template:view', projectFormsResource)
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(projectIdParamSchema)) projectId: string,
    @Query(new ZodValidationPipe(listDefinitionsQuerySchema)) query: ListDefinitionsQuery,
  ): Promise<ProjectFormListResponse> {
    return this.forms.list(actorOf(request), projectId, query);
  }

  @Route(getProjectFormRoute)
  @RequirePermission('form_template:view', projectFormsResource)
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(projectIdParamSchema)) projectId: string,
    @Param('versionId', new ZodValidationPipe(versionIdParamSchema)) versionId: string,
  ): Promise<FormVersionResponse> {
    return this.forms.get(actorOf(request), projectId, versionId);
  }
}
