import { Module } from '@nestjs/common';
import { Outbox } from '../../platform/events/outbox.js';
import { DepartureTakeBacksModule } from '../../platform/grants/departure-take-back.js';
import { IdempotencyModule } from '../../platform/idempotency/index.js';
import { ProjectStructureModule } from '../project-structure/project-structure.module.js';
import { CompanyController } from './company.controller.js';
import { ProjectSetupController } from './project-setup.controller.js';
import { ProjectSetupRepository } from './repositories/project-setup.repository.js';
import { ProjectSetupService } from './services/project-setup.service.js';
import { CompanyPeopleRepository } from './repositories/company-people.repository.js';
import { CompanyInvitationService } from './services/company-invitation.service.js';
import { OpenReviewSteps } from './services/open-review-steps.js';
import { CompanyMemberService } from './services/company-member.service.js';
import { CompanyRegisterService } from './services/company-register.service.js';
import { CompanyRoleController } from './company-role.controller.js';
import { ParticipantRemovalController } from './participant-removal.controller.js';
import { CompanyRoleRepository } from './repositories/company-role.repository.js';
import { CompanyRoleService } from './services/company-role.service.js';
import { StaffRoleRemoval } from './services/staff-role-removal.js';
import { OrganisationRepository } from './repositories/organisation.repository.js';
import { ParticipantRepository } from './repositories/participant.repository.js';
import { ProjectMemberRepository } from './repositories/project-member.repository.js';
import { UserInvitationRepository } from './repositories/user-invitation.repository.js';
import { UserRepository } from './repositories/user.repository.js';
import { InvitationJournal } from './services/invitation-journal.js';
import { InvitationTokens } from './services/invitation-tokens.js';
import { ParticipantRemovalService } from './services/participant-removal.service.js';
import { OrganisationService } from './services/organisation.service.js';
import { ParticipantService } from './services/participant.service.js';
import { ProjectMemberService } from './services/project-member.service.js';
import { UserService } from './services/user.service.js';

/**
 * Tenancy core: organisations, users, memberships, project participants and
 * members. The controllers set up an installation: the register of companies with who
 * may sign in for each, a company's staff roles (RULINGS 29), and the projects with their
 * companies and seats, and remove a company from one; for the rest, other modules call the exported services with an
 * explicit `ActorContext`. `Database` comes from the global `DatabaseModule`.
 */
@Module({
  imports: [DepartureTakeBacksModule, IdempotencyModule, ProjectStructureModule],
  controllers: [
    CompanyController,
    CompanyRoleController,
    ParticipantRemovalController,
    ProjectSetupController,
  ],
  providers: [
    CompanyPeopleRepository,
    ProjectSetupRepository,
    ProjectSetupService,
    CompanyRegisterService,
    CompanyInvitationService,
    CompanyMemberService,
    OpenReviewSteps,
    CompanyRoleRepository,
    CompanyRoleService,
    StaffRoleRemoval,
    OrganisationRepository,
    UserRepository,
    UserInvitationRepository,
    InvitationTokens,
    InvitationJournal,
    ParticipantRepository,
    ProjectMemberRepository,
    OrganisationService,
    UserService,
    { provide: Outbox, useValue: new Outbox() },
    ParticipantService,
    ProjectMemberService,
    ParticipantRemovalService,
  ],
  exports: [OrganisationService, UserService, ParticipantService, ProjectMemberService],
})
export class TenancyModule {}
