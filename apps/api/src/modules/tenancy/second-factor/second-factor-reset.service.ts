import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type SecondFactorReset, secondFactorResetRequestedV1 } from '@pm/contracts';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { TENANCY_RULES, TenancyNotFoundError, TenancyRuleError } from '../domain/tenancy.errors.js';
import { CompanyPeopleRepository } from '../repositories/company-people.repository.js';
import {
  lockMembers,
  type PeopleActor,
  refused,
  requireCompany,
  requireMayRemove,
} from '../services/company-access.js';
import { SecondFactorResetRepository } from './second-factor-reset.repository.js';

/** Whether this installation can reset a factor: the worker then has the client to do it with. */
export const SECOND_FACTOR_RESET_ENABLED = Symbol('SECOND_FACTOR_RESET_ENABLED');

/**
 * An administrator asks for a member's lost second factor to be reset. This service decides who
 * may ask and writes it down; the worker does it at the identity provider, so the internet-facing
 * process never holds the right to change anybody's credentials.
 */
@Injectable()
export class SecondFactorResetService {
  private readonly resets = new SecondFactorResetRepository();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CompanyPeopleRepository) private readonly people: CompanyPeopleRepository,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Outbox) private readonly outbox: Outbox,
    @Inject(SECOND_FACTOR_RESET_ENABLED) private readonly isEnabled: boolean,
  ) {}

  async request(actor: PeopleActor, companyId: string, membershipId: string): Promise<string> {
    if (!this.isEnabled) {
      throw new TenancyRuleError(
        TENANCY_RULES.secondFactorResetUnavailable,
        'This installation cannot reset a second factor. Ask whoever runs it.',
      );
    }
    return this.database.withTenant(actor.tenantId, async (tx) => {
      await lockMembers(tx, companyId);
      const member = await this.requireResettable(tx, actor, companyId, membershipId);
      const resetId = await this.resets.insert(tx, {
        id: randomUUID(),
        tenantId: actor.tenantId,
        membershipId,
        userId: member.userId,
        requestedBy: actor.userId,
      });
      // One was already waiting for this person: that one answers, even if it has just ended.
      if (resetId === undefined) {
        const waiting = await this.resets.latestFor(tx, member.userId);
        if (waiting === undefined) throw new Error('A reset was neither written nor found.');
        return waiting.id;
      }
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: actor.userId,
        action: 'auth.second_factor_reset.requested',
        recordType: 'membership',
        recordId: membershipId,
        after: { resetId, userId: member.userId, organisationId: companyId },
      });
      await this.outbox.emit(tx, secondFactorResetRequestedV1, {
        aggregateId: resetId,
        aggregateVersion: 1,
        actor: { type: 'user', id: actor.userId },
        payload: { reset_id: resetId },
      });
      return resetId;
    });
  }

  async latest(
    actor: PeopleActor,
    companyId: string,
    membershipId: string,
  ): Promise<SecondFactorReset | null> {
    return this.database.withTenant(actor.tenantId, async (tx) => {
      const member = await this.requireMayReset(tx, actor, companyId, membershipId);
      const row = await this.resets.latestFor(tx, member.userId);
      if (row === undefined) return null;
      return {
        resetId: row.id,
        status: row.status,
        removalStarted: row.removalStarted,
        requestedAt: row.requestedAt.toISOString(),
        completedAt: row.completedAt?.toISOString() ?? null,
        failureCode: row.status === 'failed' ? row.failureCode : null,
      };
    });
  }

  private async requireResettable(
    tx: TenantTransaction,
    actor: PeopleActor,
    companyId: string,
    membershipId: string,
  ) {
    const member = await this.requireMayReset(tx, actor, companyId, membershipId);
    if (!member.signedIn) {
      throw new TenancyRuleError(
        TENANCY_RULES.notAccepted,
        'This person has never signed in, so there is nothing to reset.',
      );
    }
    return member;
  }

  /** Who may reset a person's factor. Only they see what became of a reset. */
  private async requireMayReset(
    tx: TenantTransaction,
    actor: PeopleActor,
    companyId: string,
    membershipId: string,
  ) {
    await requireCompany(this.people, tx, companyId);
    const member = await this.people.member(tx, companyId, membershipId);
    if (member === undefined) throw new TenancyNotFoundError('Member');
    // Another administrator does it, or whoever runs the installation.
    if (member.userId === actor.userId) throw refused('You cannot reset your own second factor.');
    await requireMayRemove(
      this.people,
      tx,
      actor,
      membershipId,
      "Only the host's administrator resets this person's second factor.",
    );
    // One factor serves every company the person works for, so one company does not decide.
    if (!actor.isHostAdmin && (await this.people.isMemberElsewhere(tx, member.userId, companyId))) {
      throw refused("This person also works for another company: ask the host's administrator.");
    }
    return member;
  }
}
