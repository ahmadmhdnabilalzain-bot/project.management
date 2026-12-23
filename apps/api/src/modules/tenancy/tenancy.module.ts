import { Module } from '@nestjs/common';
import { Outbox } from '../../platform/events/outbox.js';
import { DepartureTakeBacksModule } from '../../platform/grants/departure-take-back.js';
import { IdempotencyModule } from '../../platform/idempotency/index.js';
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
 * members. Its two controllers give a company's staff roles (RULINGS 29) and remove a company from a
 * project; for the
 * rest, other modules call the exported services with an explicit
 * `ActorContext`. `Database` comes from the global `DatabaseModule`.
 */
@Module({
  imports: [DepartureTakeBacksModule, IdempotencyModule],
  controllers: [CompanyRoleController, ParticipantRemovalController],
  providers: [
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
