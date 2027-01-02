import { Body, Controller, Headers, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ImportRequirements,
  importRequirementsRoute,
  importRequirementsSchema,
  issueRequirementRoute,
  issueRequirementSchema,
  type IssueRequirement,
  listRequirementSystemsRoute,
  listAcceptedEqualsRoute,
  type AcceptedEquals,
  readRequirementDraftRoute,
  readRequirementRevisionRoute,
  type RequirementDraft,
  type RequirementImport,
  type RequirementRevision,
  type RequirementSystems,
  saveRequirementDraftRoute,
  saveRequirementDraftSchema,
  type SaveRequirementDraft,
  systemCodeSchema,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { contextOf } from '../submittals/submittal.controller.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { requirementWriter } from './requirement.access.js';
import { RequirementService } from './requirement.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const codePipe = new ZodValidationPipe(systemCodeSchema);

const view = 'requirement:view';
const manage = 'requirement:manage';
const issue = 'requirement:issue';

const targetOf = (request: FastifyRequest, projectId: string) => ({
  caller: contextOf(request, projectId).caller,
  projectId,
});

function writerOf(request: FastifyRequest, projectId: string, permission: Permission) {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) throw new Error('A guarded route has no principal.');
  return requirementWriter(principal, projectId, permission);
}

@Controller()
export class RequirementController {
  constructor(@Inject(RequirementService) private readonly requirements: RequirementService) {}

  @Route(readRequirementDraftRoute)
  @RequirePermission(manage, submittalRouteResource(manage))
  async readDraft(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('systemCode', codePipe) systemCode: string,
  ): Promise<RequirementDraft> {
    const draft = await this.requirements.readDraft(targetOf(request, projectId), systemCode);
    void reply.header('etag', formatRowVersionEtag(draft.rowVersion));
    return draft;
  }

  @Route(saveRequirementDraftRoute)
  @RequirePermission(manage, submittalRouteResource(manage))
  async saveDraft(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('systemCode', codePipe) systemCode: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(saveRequirementDraftSchema)) body: SaveRequirementDraft,
  ): Promise<RequirementDraft> {
    const draft = await this.requirements.saveDraft(
      targetOf(request, projectId),
      systemCode,
      body,
      ifMatch,
      writerOf(request, projectId, manage),
    );
    void reply.header('etag', formatRowVersionEtag(draft.rowVersion));
    return draft;
  }

  @Route(importRequirementsRoute)
  @RequirePermission(manage, submittalRouteResource(manage))
  @HttpCode(200)
  import(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(importRequirementsSchema)) body: ImportRequirements,
  ): Promise<RequirementImport> {
    return this.requirements.import(
      targetOf(request, projectId),
      body,
      writerOf(request, projectId, manage),
    );
  }

  @Route(issueRequirementRoute)
  @RequirePermission(issue, submittalRouteResource(issue))
  issue(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('systemCode', codePipe) systemCode: string,
    @Body(new ZodValidationPipe(issueRequirementSchema)) body: IssueRequirement,
  ): Promise<RequirementRevision> {
    return this.requirements.issue(
      targetOf(request, projectId),
      systemCode,
      body,
      writerOf(request, projectId, issue),
    );
  }

  @Route(listRequirementSystemsRoute)
  @RequirePermission(view, submittalRouteResource(view))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<RequirementSystems> {
    return this.requirements.listSystems(targetOf(request, projectId));
  }

  @Route(listAcceptedEqualsRoute)
  @RequirePermission(view, submittalRouteResource(view))
  listAcceptedEquals(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('systemId', idPipe) systemId: string,
  ): Promise<AcceptedEquals> {
    return this.requirements.listAcceptedEquals(targetOf(request, projectId), systemId);
  }

  @Route(readRequirementRevisionRoute)
  @RequirePermission(view, submittalRouteResource(view))
  readRevision(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('systemId', idPipe) systemId: string,
    @Param('revisionNo', new ZodValidationPipe(z.coerce.number().int().min(1).max(100_000)))
    revisionNo: number,
  ): Promise<RequirementRevision> {
    return this.requirements.readRevision(targetOf(request, projectId), systemId, revisionNo);
  }
}
