import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  getProjectReferencesRoute,
  type ProjectReferences,
  registerProjectIdSchema,
  type SetProjectReferences,
  setProjectReferencesRoute,
  setProjectReferencesSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { actorOf } from './actor.js';
import { projectRegisterResource } from './project-setup.resource.js';
import { ProjectReferencesService } from './services/project-references.service.js';
import { ProjectSetupService } from './services/project-setup.service.js';

const projectPipe = new ZodValidationPipe(registerProjectIdSchema);

const versioned = (reply: FastifyReply, references: ProjectReferences): ProjectReferences => {
  reply.header('etag', formatRowVersionEtag(references.rowVersion));
  return references;
};

/** HTTP transport of the official references of a project. */
@Controller()
export class ProjectReferencesController {
  constructor(
    @Inject(ProjectReferencesService) private readonly references: ProjectReferencesService,
    @Inject(ProjectSetupService) private readonly setup: ProjectSetupService,
  ) {}

  @Route(getProjectReferencesRoute)
  @CompanyRoute()
  @RequirePermission('participant:view', projectRegisterResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<ProjectReferences> {
    const actor = actorOf(request);
    await this.setup.requireSeesProject(actor, projectId);
    return versioned(reply, await this.references.read(actor, projectId));
  }

  @Route(setProjectReferencesRoute)
  @CompanyRoute()
  @RequirePermission('project:edit', projectRegisterResource)
  async set(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(setProjectReferencesSchema)) body: SetProjectReferences,
  ): Promise<ProjectReferences> {
    const version = parseIfMatch(request.headers['if-match']);
    const actor = actorOf(request);
    return versioned(reply, await this.references.write(actor, projectId, version, body));
  }
}
