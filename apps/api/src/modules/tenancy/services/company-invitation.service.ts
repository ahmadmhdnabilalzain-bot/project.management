/** Inviting a person into a company, and the invitations nobody has accepted yet. */
import { Inject, Injectable } from '@nestjs/common';
import { isRecordOnlyOrganisation, PROBLEM_CODES } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { InvitationList, InviteMember, ListQuery } from '../company.contract.js';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import {
  CompanyPeopleRepository,
  type OpenInvitationRecord,
} from '../repositories/company-people.repository.js';
import { OrganisationRepository } from '../repositories/organisation.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import {
  cursorList,
  endMember,
  lockMembers,
  type PeopleActor,
  readPage,
  recordAccessChange,
  refused,
  requireCompany,
  requireMayRemove,
} from './company-access.js';
import { UserService } from './user.service.js';

export interface Issued {
  readonly invitationId: string;
  readonly membershipId: string;
  readonly expiresInSeconds: number;
  /** Given to the caller once; never stored and never logged. */
  readonly token: string;
}

/** RULINGS section 4: single invitations of one inviter in an hour. */
export const INVITATIONS_PER_HOUR = 30;
const SECONDS_PER_HOUR = 3600;
const INVITATIONS = cursorList('company-invitations', 'invitationId');

/** 429: this person has issued as many invitations as an hour allows. */
export class InvitationLimitError extends DomainError {
  readonly retryAfterSeconds = SECONDS_PER_HOUR;

  constructor() {
    super(
      PROBLEM_CODES.rateLimited,
      429,
      `No more than ${String(INVITATIONS_PER_HOUR)} invitations in an hour.`,
    );
  }
}

@Injectable()
export class CompanyInvitationService {
  constructor(
    @Inject(Database) readonly database: Database,
    @Inject(CompanyPeopleRepository) readonly people: CompanyPeopleRepository,
    @Inject(OrganisationRepository) private readonly organisations: OrganisationRepository,
    @Inject(UserRepository) readonly users: UserRepository,
    @Inject(UserService) private readonly invitations: UserService,
    @Inject(AuditWriter) readonly audit: AuditWriter,
    @Inject(CursorSigner) readonly cursors: CursorSigner,
    @InjectPinoLogger(CompanyInvitationService.name) readonly logger: PinoLogger,
  ) {}

  /** Runs in a transaction bound to the invited company (`UserService.invitationScope`). */
  async inviteIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    companyId: string,
    { displayName, email, companyRole }: InviteMember,
  ): Promise<Issued> {
    await this.requireSignInCompany(tx, companyId);
    this.requireMayInvite(actor, companyId, companyRole);
    await this.requireUnderInvitationLimit(tx, actor);
    const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
    const user = await this.users.insertUser(tx, actor.tenantId, {
      displayName,
      locale: 'en',
      mobile: null,
    });
    const membership = await this.users.insertMembership(tx, actor.tenantId, actor.userId, {
      userId: user.id,
      organisationId: companyId,
      jobTitle: null,
    });
    if (companyRole !== undefined) {
      await this.people.addRole(tx, {
        tenantId: actor.tenantId,
        membershipId: membership.id,
        roleKey: companyRole,
        createdBy: actor.userId,
      });
    }
    const invitation = await this.invitations.inviteIn(tx, context, user.id, {
      organisationId: companyId,
      address: email,
    });
    return this.issued(actor, companyId, membership.id, invitation);
  }

  /** A new link for an open invitation, which ends the earlier one. Same scope as `inviteIn`. */
  async renewIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    companyId: string,
    invitationId: string,
    email: string,
  ): Promise<Issued> {
    await this.requireSignInCompany(tx, companyId);
    const open = await this.openInvitation(tx, companyId, invitationId);
    const roles = await this.people.roles(tx, open.membershipId);
    // Whoever sets the address decides who gets the login, and so the roles that come with it.
    if (!actor.isHostAdmin) {
      if (roles.length > 0) {
        throw refused("Only the host's administrator renews the invitation of an administrator.");
      }
      if (await this.people.isMemberElsewhere(tx, open.userId, companyId)) {
        throw refused('This person belongs to another company too.');
      }
    } else if (companyId !== actor.orgId && !roles.includes('organisation_admin')) {
      throw refused("A company's administrator invites its other people.");
    }
    await this.requireUnderInvitationLimit(tx, actor);
    const invitation = await this.invitations.inviteIn(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      open.userId,
      { organisationId: companyId, address: email },
    );
    return this.issued(actor, companyId, open.membershipId, invitation);
  }

  /** Ids only: the name, the address and the token stay out of the log. */
  private issued(
    actor: PeopleActor,
    companyId: string,
    membershipId: string,
    invitation: Omit<Issued, 'membershipId'>,
  ): Issued {
    const { invitationId } = invitation;
    this.logger.info(
      {
        tenantId: actor.tenantId,
        organisationId: companyId,
        invitationId,
        membershipId,
        actorUserId: actor.userId,
      },
      'Invitation of a company member issued',
    );
    return { ...invitation, membershipId };
  }

  async listInvitations(
    actor: PeopleActor,
    companyId: string,
    query: ListQuery,
  ): Promise<InvitationList> {
    return readPage(
      this,
      {
        cursor: INVITATIONS,
        tenantId: actor.tenantId,
        filters: { companyId },
        query,
        positionOf: (invitation) => invitation.invitationId,
      },
      async (tx, page) => {
        await requireCompany(this.people, tx, companyId);
        const open = await this.people.openInvitations(tx, companyId, page);
        return Promise.all(open.map((row) => this.toInvitation(tx, row)));
      },
    );
  }

  async withdraw(actor: PeopleActor, companyId: string, invitationId: string): Promise<void> {
    await this.database.withTenant(actor.tenantId, async (tx) => {
      await lockMembers(tx, companyId);
      await requireCompany(this.people, tx, companyId);
      const open = await this.openInvitation(tx, companyId, invitationId);
      const current = await this.users.lockUserById(tx, open.userId);
      if (current === undefined) throw new TenancyNotFoundError('Invitation');
      await requireMayRemove(this.people, tx, actor, open.membershipId);
      await this.people.revokeInvitations(tx, open.userId, companyId);
      // Somebody who never signed in was only ever this invitation.
      if (current.identityId === null) {
        await endMember(this, tx, actor, {
          companyId,
          membershipId: open.membershipId,
          userId: open.userId,
        });
      }
      await recordAccessChange(this, tx, actor, {
        action: 'invitation.withdrawn',
        recordType: 'user_invitation',
        recordId: invitationId,
        userId: open.userId,
      });
    });
  }

  private requireMayInvite(
    actor: PeopleActor,
    companyId: string,
    companyRole: InviteMember['companyRole'],
  ): void {
    if (companyRole !== undefined && !actor.isHostAdmin) {
      throw refused("Only the host's administrator makes a company's administrator.");
    }
    if (companyId !== actor.orgId && companyRole === undefined) {
      throw refused("You invite another company's administrator; they invite their own people.");
    }
  }

  private async requireUnderInvitationLimit(
    tx: TenantTransaction,
    actor: PeopleActor,
  ): Promise<void> {
    // Held to the end of the transaction, so that parallel requests are counted.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`pm.invitations:${actor.userId}`}, 0))`,
    );
    if ((await this.people.issuedLately(tx, actor.userId)) >= INVITATIONS_PER_HOUR) {
      throw new InvitationLimitError();
    }
  }

  private async requireSignInCompany(tx: TenantTransaction, companyId: string): Promise<void> {
    const organisation = await this.organisations.findByIdLocked(tx, companyId, 'share');
    if (organisation === undefined) throw new TenancyNotFoundError('Company');
    if (isRecordOnlyOrganisation(organisation.partyTypes)) {
      throw new TenancyRuleError(
        TENANCY_RULES.recordOnlyParticipant,
        'This company is on record only and has no login.',
      );
    }
  }

  private async openInvitation(
    tx: TenantTransaction,
    companyId: string,
    invitationId: string,
  ): Promise<OpenInvitationRecord> {
    const [open] = await this.people.openInvitations(tx, companyId, {
      invitationId,
      after: undefined,
      limit: 1,
    });
    if (open === undefined) throw new TenancyNotFoundError('Invitation');
    return open;
  }

  private async toInvitation(tx: TenantTransaction, row: OpenInvitationRecord) {
    return {
      ...row,
      companyRoles: await this.people.roles(tx, row.membershipId),
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  }
}
