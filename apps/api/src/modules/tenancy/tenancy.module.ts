import { Module } from '@nestjs/common';
import { Outbox } from '../../platform/events/outbox.js';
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
 * members. No controllers yet (authentication, ADR-0011, is not built); other
 * modules and later HTTP adapters call the exported services with an explicit
 * `ActorContext`. `Database` comes from the global `DatabaseModule`.
 */
@Module({
  providers: [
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
