import { randomUUID } from 'node:crypto';
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type ListLocationsQuery,
  listLocationsQuerySchema,
  listRegisterLocationsRoute,
  type LocationPage,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AllowedWhileSuspended,
  CompanyRoute,
  RequirePermission,
} from '../../platform/authz/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { LocationList } from '../project-structure/location-list.js';
import { actorOf } from './actor.js';
import { createdOnce } from './company-command.js';
import { listCompaniesQuerySchema, type ListQuery } from '@pm/contracts';
import {
  activateParticipantRoute,
  appointCompanyRoute,
  type AppointCompany,
  appointCompanySchema,
  assignProjectRoleRoute,
  type AssignSeatRole,
  assignSeatRoleSchema,
  type CreateProject,
  createProjectRoute,
  createProjectSchema,
  listParticipationsRoute,
  listRegisteredProjectsRoute,
  listAssignableRolesRoute,
  assignableRolesQuerySchema,
  type AssignableRoles,
  type AssignableRolesQuery,
  listSeatsRoute,
  participantIdParamSchema,
  type Participation,
  type ParticipationList,
  type Project,
  registerProjectIdSchema,
  type ProjectList,
  projectMemberIdParamSchema,
  participantStandingSchema,
  type ParticipantStanding,
  reinstateParticipantRoute,
  suspendParticipantRoute,
  removeProjectRoleRoute,
  removeSeatRoute,
  roleKeyParamSchema,
  type Seat,
  type SeatCompany,
  type SeatList,
  seatPersonRoute,
  seatPersonSchema,
} from '@pm/contracts';
import { projectRegisterResource } from './project-setup.resource.js';
import { ParticipantStandingService } from './services/participant-standing.service.js';
import { ProjectSetupService } from './services/project-setup.service.js';

const projectPipe = new ZodValidationPipe(registerProjectIdSchema);
const participantPipe = new ZodValidationPipe(participantIdParamSchema);
const memberPipe = new ZodValidationPipe(projectMemberIdParamSchema);
const rolePipe = new ZodValidationPipe(roleKeyParamSchema);
const queryPipe = new ZodValidationPipe(listCompaniesQuerySchema);

/** HTTP transport of project set-up: projects, appointments, seats and roles. */
@Controller()
export class ProjectSetupController {
  constructor(
    @Inject(ProjectSetupService) private readonly service: ProjectSetupService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(LocationList) private readonly locationList: LocationList,
    @Inject(ParticipantStandingService) private readonly standing: ParticipantStandingService,
  ) {}

  @Route(listRegisteredProjectsRoute)
  @CompanyRoute()
  // Held by the host's administrator and auditor and by a company's administrator alike.
  @RequirePermission('participant:view', projectRegisterResource)
  async projects(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(queryPipe) query: ListQuery,
  ): Promise<ProjectList> {
    const list = await this.service.listProjects(actorOf(request), query);
    this.link(reply, listRegisteredProjectsRoute.path, list.page);
    return list;
  }

  @Route(createProjectRoute)
  @CompanyRoute()
  @RequirePermission('project:create', projectRegisterResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(new ZodValidationPipe(createProjectSchema)) body: CreateProject,
  ): Promise<Project> {
    const actor = actorOf(request);
    const projectId = randomUUID();
    return createdOnce(
      this.idempotency,
      {
        request,
        reply,
        route: createProjectRoute,
        pathParams: {},
        body,
        scope: { tenantId: actor.tenantId, projectId },
      },
      (tx) => this.service.createIn(tx, actor, projectId, body),
    );
  }

  @Route(listParticipationsRoute)
  @CompanyRoute()
  @RequirePermission('participant:view', projectRegisterResource)
  async participants(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Query(queryPipe) query: ListQuery,
  ): Promise<ParticipationList> {
    const list = await this.service.listParticipations(actorOf(request), projectId, query);
    this.link(reply, listParticipationsRoute.path.replace('{projectId}', projectId), list.page);
    return list;
  }

  @Route(appointCompanyRoute)
  @CompanyRoute()
  @RequirePermission('participant:invite', projectRegisterResource)
  async appoint(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(appointCompanySchema)) body: AppointCompany,
  ): Promise<Participation> {
    const actor = actorOf(request);
    return createdOnce(
      this.idempotency,
      {
        request,
        reply,
        route: appointCompanyRoute,
        pathParams: { projectId },
        body,
        scope: { tenantId: actor.tenantId, projectId },
      },
      (tx) => this.service.appointIn(tx, actor, projectId, body),
    );
  }

  @Route(activateParticipantRoute)
  @CompanyRoute()
  @RequirePermission('participant:edit', projectRegisterResource)
  async activate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('participantId', participantPipe) participantId: string,
  ): Promise<Participation> {
    const actor = actorOf(request);
    return createdOnce(
      this.idempotency,
      {
        request,
        reply,
        route: activateParticipantRoute,
        pathParams: { projectId, participantId },
        body: {},
        scope: { tenantId: actor.tenantId, projectId },
      },
      (tx) => this.service.activateIn(tx, actor, projectId, participantId),
    );
  }

  @Route(suspendParticipantRoute)
  @CompanyRoute()
  @RequirePermission('participant:edit', projectRegisterResource)
  async suspend(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('participantId', participantPipe) participantId: string,
    @Body(new ZodValidationPipe(participantStandingSchema)) body: ParticipantStanding,
  ): Promise<Participation> {
    const actor = actorOf(request);
    return createdOnce(
      this.idempotency,
      {
        request,
        reply,
        route: suspendParticipantRoute,
        pathParams: { projectId, participantId },
        body,
        scope: { tenantId: actor.tenantId, projectId },
      },
      (tx) => this.standing.suspendIn(tx, actor, { projectId, participantId, reason: body.reason }),
    );
  }

  @Route(reinstateParticipantRoute)
  @CompanyRoute()
  @RequirePermission('participant:edit', projectRegisterResource)
  async reinstate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('participantId', participantPipe) participantId: string,
    @Body(new ZodValidationPipe(participantStandingSchema)) body: ParticipantStanding,
  ): Promise<Participation> {
    const actor = actorOf(request);
    return createdOnce(
      this.idempotency,
      {
        request,
        reply,
        route: reinstateParticipantRoute,
        pathParams: { projectId, participantId },
        body,
        scope: { tenantId: actor.tenantId, projectId },
      },
      (tx) =>
        this.standing.reinstateIn(tx, actor, { projectId, participantId, reason: body.reason }),
    );
  }

  @Route(listRegisterLocationsRoute)
  @CompanyRoute()
  @RequirePermission('role:assign', projectRegisterResource)
  async locations(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listLocationsQuerySchema)) query: ListLocationsQuery,
  ): Promise<LocationPage> {
    await this.service.requireSeesProject(actorOf(request), projectId);
    const list = await this.locationList.list(actorOf(request).tenantId, projectId, query);
    const path = listRegisterLocationsRoute.path.replace('{projectId}', projectId);
    this.link(reply, path, list.page);
    return list;
  }

  @Route(listSeatsRoute)
  @CompanyRoute()
  @RequirePermission('role:view', projectRegisterResource)
  async seats(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('participantId', participantPipe) participantId: string,
    @Query(queryPipe) query: ListQuery,
  ): Promise<SeatList> {
    const list = await this.service.listSeats(actorOf(request), projectId, participantId, query);
    const path = listSeatsRoute.path
      .replace('{projectId}', projectId)
      .replace('{participantId}', participantId);
    this.link(reply, path, list.page);
    return list;
  }

  @Route(listAssignableRolesRoute)
  @CompanyRoute()
  @RequirePermission('role:assign', projectRegisterResource)
  async assignableRoles(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('participantId', participantPipe) participantId: string,
    @Query(new ZodValidationPipe(assignableRolesQuerySchema)) query: AssignableRolesQuery,
  ): Promise<AssignableRoles> {
    return this.service.assignableRoles(actorOf(request), projectId, participantId, query.userId);
  }

  @Route(seatPersonRoute)
  @CompanyRoute()
  @RequirePermission('role:assign', projectRegisterResource)
  async seat(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('participantId', participantPipe) participantId: string,
    @Body(new ZodValidationPipe(seatPersonSchema)) body: SeatCompany,
  ): Promise<Seat> {
    const actor = actorOf(request);
    return createdOnce(
      this.idempotency,
      { request, reply, route: seatPersonRoute, pathParams: { projectId, participantId }, body },
      (tx) => this.service.seatIn(tx, actor, projectId, participantId, body),
    );
  }

  @Route(assignProjectRoleRoute)
  @CompanyRoute()
  @RequirePermission('role:assign', projectRegisterResource)
  async assign(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('projectMemberId', memberPipe) projectMemberId: string,
    @Body(new ZodValidationPipe(assignSeatRoleSchema)) body: AssignSeatRole,
  ): Promise<Seat> {
    const actor = actorOf(request);
    return createdOnce(
      this.idempotency,
      {
        request,
        reply,
        route: assignProjectRoleRoute,
        pathParams: { projectId, projectMemberId },
        body,
      },
      (tx) => this.service.assignRoleIn(tx, actor, projectId, projectMemberId, body),
    );
  }

  @Route(removeSeatRoute)
  @CompanyRoute()
  // Taking access away stays possible while the company is suspended.
  @AllowedWhileSuspended()
  @RequirePermission('role:assign', projectRegisterResource)
  async unseat(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('projectMemberId', memberPipe) projectMemberId: string,
  ): Promise<{ projectMemberId: string }> {
    await this.service.removeSeat(actorOf(request), projectId, projectMemberId);
    return { projectMemberId };
  }

  @Route(removeProjectRoleRoute)
  @CompanyRoute()
  @AllowedWhileSuspended()
  @RequirePermission('role:assign', projectRegisterResource)
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('projectMemberId', memberPipe) projectMemberId: string,
    @Param('roleKey', rolePipe) roleKey: string,
  ): Promise<{ roleKey: string }> {
    await this.service.removeRole(actorOf(request), projectId, projectMemberId, roleKey);
    return { roleKey };
  }

  private link(
    reply: FastifyReply,
    path: string,
    { limit, nextCursor }: { limit: number; nextCursor: string | null },
  ): void {
    if (nextCursor !== null) reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
  }
}
