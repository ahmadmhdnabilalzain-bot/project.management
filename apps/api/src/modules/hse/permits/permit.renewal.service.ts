/**
 * The next period of a running permit: the holder's side asks in its last hours, and a second
 * person approves after the checks ran again. No permit lasts past the longest time of its kind.
 */
import { PTW_TYPES, type PtwStatus, type PtwTypeKey, type RenewPermit } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { validityAllowed, withinTotal } from './domain/lifecycle.js';
import { type CommandDependencies, NO_RENEWAL_REQUEST, ownPermit } from './permit.command.js';
import {
  notRenewalDue,
  permitForbidden,
  renewalNotRequested,
  totalValidityExceeded,
  validityExceeded,
} from './permit.errors.js';
import type { PermitEvaluation } from './permit.evaluation.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';
import type { Change } from './permit.service.js';
import { PERMIT_RECORD_TYPE, type PermitTransitions } from './permit.transitions.js';

export interface RenewalDependencies extends CommandDependencies {
  readonly repository: PermitRepository;
  readonly evaluation: PermitEvaluation;
  readonly transitions: PermitTransitions;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export class PermitRenewal {
  constructor(private readonly deps: RenewalDependencies) {}

  async request(tx: TenantTransaction, change: Change, input: RenewPermit): Promise<void> {
    const { permit, now, status } = await ownPermit(this.deps, tx, change, 'ptw:edit');
    const { userId } = change.caller.principal;
    const validTo = new Date(input.validTo);
    await this.periodAllowed(tx, permit, { validTo, now, status });
    await this.deps.repository.update(tx, permit.id, {
      renewalRequestedTo: validTo,
      renewalRequestedBy: userId,
      renewalRequestedAt: now,
      updatedBy: userId,
      updatedAt: now,
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'ptw.renewal_requested',
      recordType: PERMIT_RECORD_TYPE,
      recordId: permit.id,
      after: { validTo: input.validTo },
    });
  }

  /** By a person who neither asked for the period nor holds the permit. */
  async approve(tx: TenantTransaction, change: Change, input: RenewPermit): Promise<void> {
    const { permit, now, status } = await ownPermit(this.deps, tx, change, 'ptw:renew');
    const validTo = new Date(input.validTo);
    await this.periodAllowed(tx, permit, { validTo, now, status });
    const { userId } = change.caller.principal;
    if (userId === permit.holderUserId) throw permitForbidden();
    const requestedBy = permit.renewalRequestedBy;
    // The approval names the period: what was asked for may have changed since it was read.
    if (requestedBy === null || permit.renewalRequestedTo?.getTime() !== validTo.getTime()) {
      throw renewalNotRequested();
    }
    if (userId === requestedBy) throw permitForbidden();
    await this.deps.evaluation.require(tx, { ...permit, validTo }, 'renew', now);
    // Read under the place lock that the checks took: an overlap accepted before it is void.
    const renewedAt = this.deps.clock.now();
    await this.deps.repository.addRenewal(tx, {
      tenantId: permit.tenantId,
      projectId: permit.projectId,
      permitId: permit.id,
      renewalDate: dubaiDateOf(now),
      periodStart: permit.validTo,
      validTo,
      requestedBy,
      renewedBy: userId,
      renewedAt,
    });
    await this.deps.transitions.move(tx, permit, {
      to: 'active',
      cause: { kind: 'user', userId },
      at: now,
      action: 'ptw.renewed',
      changes: { validTo, ...NO_RENEWAL_REQUEST },
    });
  }

  /** Due, once a Dubai day, at most a day long, and within the longest time of the kind. */
  private async periodAllowed(
    tx: TenantTransaction,
    permit: StoredPermit,
    { validTo, now, status }: { validTo: Date; now: Date; status: PtwStatus },
  ): Promise<void> {
    if (status !== 'renewal_due') throw notRenewalDue();
    if (!validityAllowed(permit.validTo, validTo)) throw validityExceeded();
    const { maxTotalDays } = PTW_TYPES[permit.typeKey as PtwTypeKey];
    if (!withinTotal(permit.validFrom, validTo, maxTotalDays)) throw totalValidityExceeded();
    const today = dubaiDateOf(now);
    const renewals = await this.deps.repository.renewals(tx, permit.id);
    if (renewals.some((renewal) => renewal.renewalDate === today)) throw notRenewalDue();
  }
}
