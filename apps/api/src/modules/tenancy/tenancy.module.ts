import { Module } from '@nestjs/common';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyModule } from '../../platform/idempotency/index.js';
import { CompanyController } from './company.controller.js';
import { ProjectSetupController } from './project-setup.controller.js';
import { ProjectSetupRepository } from './repositories/project-setup.repository.js';
import { ProjectSetupService } from './services/project-setup.service.js';
import { CompanyPeopleRepository } from './repositories/company-people.repository.js';
import { CompanyInvitationService } from './services/company-invitation.service.js';
import { CompanyMemberService } from './services/company-member.service.js';
import { CompanyRegisterService } from './services/company-register.service.js';
import { OrganisationRepository } from './repositories/organisation.repository.js';
import { ParticipantRepository } from './repositories/participant.repository.js';
import { ProjectMemberRepository } from './repositories/project-member.repository.js';
import { UserInvitationRepository } from './repositories/user-invitation.repository.js';
import { UserRepository } from './repositories/user.repository.js';
import { InvitationJournal } from './services/invitation-journal.js';
import { InvitationTokens } from './services/invitation-tokens.js';
import { OrganisationService } from './services/organisation.service.js';
import { ParticipantService } from './services/participant.service.js';
import { ProjectMemberService } from './services/project-member.service.js';
import { UserService } from './services/user.service.js';

/**
 * Tenancy core: organisations, users, memberships, project participants and
 * members. The controllers set up an installation: the register of companies and
 * who may sign in for each, and the projects with their companies and seats; for the rest, other modules call the exported services with an
 * explicit `ActorContext`. `Database` comes from the global `DatabaseModule`.
 */
@Module({
  imports: [IdempotencyModule],
  controllers: [CompanyController, ProjectSetupController],
  providers: [
    CompanyPeopleRepository,
    ProjectSetupRepository,
    ProjectSetupService,
    CompanyRegisterService,
    CompanyInvitationService,
    CompanyMemberService,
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
  ],
  exports: [OrganisationService, UserService, ParticipantService, ProjectMemberService],
})
export class TenancyModule {}
