/** Inviting a person into a company, and the invitations nobody has accepted yet. */
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  companyAdministratorInvitedV1,
  companyInvitationRenewedV1,
  isRecordOnlyOrganisation,
  PROBLEM_CODES,
} from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { InvitationList, InviteMember, ListQuery } from '@pm/contracts';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import {
  CompanyPeopleRepository,
  type CompanyRow,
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
import { StaffRoleRemoval } from './staff-role-removal.js';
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
    @Inject(StaffRoleRemoval) readonly staffRoles: StaffRoleRemoval,
    @Inject(Outbox) private readonly outbox: Outbox,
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
    const invitedInto = await this.requireSignInCompany(tx, companyId);
    await this.requireMayInvite(tx, actor, invitedInto, companyRole);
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
    if (companyRole !== undefined) {
      // Who may sign in as an administrator is on the record by itself.
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: 'company_role.appointed',
        recordType: 'membership',
        recordId: membership.id,
        after: { userId: user.id, organisationId: companyId, role: companyRole },
      });
      if (actor.isHostAdmin) {
        await this.tellAdministrators(tx, companyAdministratorInvitedV1, actor, companyId, user.id);
      }
    }
    return this.issued(actor, companyId, membership.id, invitation);
  }

  /** Whoever sets the address of a pending person decides who gets the login, and what it holds. */
  private async requireMayRenew(
    tx: TenantTransaction,
    actor: PeopleActor,
    organisation: CompanyRow,
    open: OpenInvitationRecord,
    address: string,
  ): Promise<void> {
    const companyId = organisation.id;
    const roles = await this.people.roles(tx, open.membershipId);
    const moves = !(await this.invitations.isInvitedAddress(
      tx,
      open.invitationId,
      open.userId,
      address,
    ));
    const holdsSeats = (await this.people.seatsOf(tx, open.userId, companyId)).length > 0;
    const administrators = await this.people.administratorsOf(tx, companyId);
    if (actor.isHostAdmin) {
      if (companyId === actor.orgId) return;
      if (!roles.includes('organisation_admin')) {
        throw refused("A company's administrator invites its other people.");
      }
      // A company that can speak for itself, or a person already on a project, is its own affair.
      if (moves && (holdsSeats || administrators.length > 0)) {
        throw refused(
          "The company's own administrator corrects the address.",
          PROBLEM_CODES.companyDecidesItself,
        );
      }
      return;
    }
    const mayRenewAdministrator =
      !organisation.tenantOwned &&
      administrators.includes(actor.userId) &&
      roles.every((role) => role === 'organisation_admin');
    if (roles.length > 0 && !mayRenewAdministrator) {
      throw refused("Only an administrator of this company renews this person's invitation.");
    }
    if (await this.people.isMemberElsewhere(tx, open.userId, companyId)) {
      throw refused('This person belongs to another company too.');
    }
    if (moves && holdsSeats) {
      throw refused(
        'This person holds seats on projects. End the seats first, then renew.',
        PROBLEM_CODES.seatsHeld,
      );
    }
  }

  /** Nobody who decides who may sign in does it unseen: the other administrators are told. */
  private async tellAdministrators(
    tx: TenantTransaction,
    event: typeof companyAdministratorInvitedV1 | typeof companyInvitationRenewedV1,
    actor: PeopleActor,
    companyId: string,
    invitedUserId: string,
  ): Promise<void> {
    const others = (await this.people.administratorsOf(tx, companyId)).filter(
      (userId) => userId !== actor.userId && userId !== invitedUserId,
    );
    if (others.length === 0) return;
    await this.outbox.emit(tx, event, {
      aggregateId: randomUUID(),
      aggregateVersion: 1,
      actor: { type: 'user', id: actor.userId },
      payload: { organisation_id: companyId, user_id: invitedUserId },
    });
  }

  /** A new link for an open invitation, which ends the earlier one. Same scope as `inviteIn`. */
  async renewIn(
    tx: TenantTransaction,
    actor: PeopleActor,
    companyId: string,
    invitationId: string,
    email: string,
  ): Promise<Issued> {
    const organisation = await this.requireSignInCompany(tx, companyId);
    const open = await this.openInvitation(tx, companyId, invitationId);
    await this.requireMayRenew(tx, actor, organisation, open, email);
    await this.requireUnderInvitationLimit(tx, actor);
    const invitation = await this.invitations.inviteIn(
      tx,
      { tenantId: actor.tenantId, actorUserId: actor.userId },
      open.userId,
      { organisationId: companyId, address: email },
    );
    await this.tellAdministrators(tx, companyInvitationRenewedV1, actor, companyId, open.userId);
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
      const companyRoles = await requireMayRemove(this.people, tx, actor, open.membershipId);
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
        after: { userId: open.userId, organisationId: companyId, companyRoles },
      });
    });
  }

  /**
   * A company's administrators are made by the host only until one of them can sign in; from
   * then on by the company itself. Everybody else is invited by their own company.
   */
  private async requireMayInvite(
    tx: TenantTransaction,
    actor: PeopleActor,
    { id: companyId, tenantOwned }: CompanyRow,
    companyRole: InviteMember['companyRole'],
  ): Promise<void> {
    if (companyRole === undefined) {
      if (companyId === actor.orgId) return;
      throw refused("You invite another company's administrator; they invite their own people.");
    }
    const administrators = await this.people.administratorsOf(tx, companyId);
    if (actor.isHostAdmin) {
      if (companyId === actor.orgId || administrators.length === 0) return;
      throw refused(
        "This company's own administrators invite further ones.",
        PROBLEM_CODES.companyDecidesItself,
      );
    }
    if (tenantOwned || companyId !== actor.orgId || !administrators.includes(actor.userId)) {
      throw refused("Only the host's administrator makes a company's first administrator.");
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

  private async requireSignInCompany(
    tx: TenantTransaction,
    companyId: string,
  ): Promise<CompanyRow> {
    const organisation = await this.organisations.findByIdLocked(tx, companyId, 'share');
    if (organisation === undefined) throw new TenancyNotFoundError('Company');
    if (isRecordOnlyOrganisation(organisation.partyTypes)) {
      throw new TenancyRuleError(
        TENANCY_RULES.recordOnlyParticipant,
        'This company is on record only and has no login.',
      );
    }
    // The row with the operator's mark, which tells the host company from the others.
    return requireCompany(this.people, tx, companyId);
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
