/** Collects the facts of a permit, runs its type's checks and keeps the results. */
import {
  PTW_TYPES,
  PTW_TYPE_VERSION,
  type PtwFileRole,
  type PtwReadingKind,
  type PtwTeamRole,
  type PtwTypeKey,
} from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { effectiveLimits } from '../limits/domain.js';
import type { HseLimitRepository } from '../limits/hse-limit.repository.js';
import { evaluatePermitChecks, type CheckResult } from './domain/checks.js';
import { isIncompatible, sharesPlace } from './domain/lifecycle.js';
import {
  conflictAckRequired,
  prerequisiteUnmet,
  stopStands,
  teamInductionInvalid,
} from './permit.errors.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';

export type CheckPhase = 'request' | 'issue' | 'authorise' | 'accept' | 'renew' | 'lift';

export interface Conflict {
  readonly permit: StoredPermit;
  readonly acknowledged: boolean;
}

export class PermitEvaluation {
  constructor(
    private readonly repository: PermitRepository,
    private readonly limits: HseLimitRepository,
  ) {}

  /**
   * The unfinished permits of an incompatible type in the same place and time. While a renewal is
   * asked for, the time is the one asked for, and each overlap is weighed again for it.
   */
  async conflicts(tx: TenantTransaction, stored: StoredPermit, now: Date): Promise<Conflict[]> {
    const asked = stored.renewalRequestedTo;
    const permit = asked && asked > stored.validTo ? { ...stored, validTo: asked } : stored;
    const others = (await this.repository.overlapping(tx, permit, now)).filter(
      (other) =>
        isIncompatible(permit.typeKey as PtwTypeKey, other.typeKey as PtwTypeKey) &&
        sharesPlace(permit.locationPath, other.locationPath),
    );
    if (others.length === 0) return [];
    const acknowledged = await this.repository.acknowledged(tx, permit.id);
    const changed = new Map(
      await this.repository.lastChanged(tx, [permit.id, ...others.map((o) => o.id)]),
    );
    const requestedAt = permit.renewalRequestedAt;
    if (requestedAt && requestedAt > (changed.get(permit.id) ?? requestedAt)) {
      changed.set(permit.id, requestedAt);
    }
    // An overlap was weighed as it stood: a permit sent again or renewed since is weighed again.
    // Accepted in the same instant as a change does not say which came first, so it does not count.
    const stands = (at: Date | undefined, otherId: string) =>
      at !== undefined &&
      [permit.id, otherId].every((id) => {
        const last = changed.get(id);
        return last === undefined || at > last;
      });
    return others.map((other) => ({
      permit: other,
      acknowledged: stands(acknowledged.get(other.id), other.id),
    }));
  }

  /**
   * Runs the checks, stores them and throws unless all pass. A request is judged without the
   * overlaps: its issuer weighs those.
   */
  async require(
    tx: TenantTransaction,
    permit: StoredPermit,
    phase: CheckPhase,
    now: Date,
  ): Promise<void> {
    await this.repository.lockPlaces(tx, permit.projectId);
    // A renewal puts nothing new to work: the running permit can be stopped itself.
    if (phase !== 'renew' && (await this.stopHolds(tx, permit, phase, now))) throw stopStands();
    const results = await this.run(tx, permit, phase, now);
    await this.repository.addChecks(
      tx,
      permit.id,
      results.map((result) => ({
        tenantId: permit.tenantId,
        projectId: permit.projectId,
        permitId: permit.id,
        phase,
        checkKey: result.key,
        passed: result.passed,
        detail: result.detail,
        typeVersion: PTW_TYPE_VERSION,
        evaluatedAt: now,
      })),
    );
    const failed = results.filter(
      (result) => !result.passed && !(phase === 'request' && result.key === 'no_conflict'),
    );
    if (failed.length === 0) return;
    if (failed.every((result) => result.key === 'no_conflict')) throw conflictAckRequired();
    if (failed.every((result) => result.detail === 'induction_invalid')) {
      throw teamInductionInvalid();
    }
    throw prerequisiteUnmet({
      missing: failed.map((result) => `${result.key}:${result.detail}`).join(','),
    });
  }

  /**
   * While a stop of the client side or a consultant stands, no other permit of its type goes to
   * work in an overlapping place, whoever holds it; no accepted overlap gets round it. Lifting such
   * a stop is not held back by another one, or two stops could never be lifted.
   */
  private async stopHolds(
    tx: TenantTransaction,
    permit: StoredPermit,
    phase: CheckPhase,
    now: Date,
  ): Promise<boolean> {
    const { repository } = this;
    if (
      phase === 'lift' &&
      permit.suspendedOrgId !== null &&
      (await repository.isOverseersStop(tx, permit.projectId, permit.suspendedOrgId))
    ) {
      return false;
    }
    const stopped = await repository.stoppedByOverseers(tx, permit, now);
    return stopped.some((other) => sharesPlace(permit.locationPath, other.locationPath));
  }

  private async run(
    tx: TenantTransaction,
    permit: StoredPermit,
    phase: CheckPhase,
    now: Date,
  ): Promise<CheckResult[]> {
    const { repository } = this;
    const available = await repository.availableFiles(tx, permit.id);
    const readings = await repository.readings(tx, permit.id);
    const limits = await this.limits.list(tx, permit.projectId, permit.ownerOrgId);
    const conflicts = await this.conflicts(tx, permit, now);
    // Before any renewal, the running period began when the permit did.
    const periodStart =
      (await repository.renewals(tx, permit.id)).at(-1)?.periodStart ?? permit.validFrom;
    return evaluatePermitChecks(
      PTW_TYPES[permit.typeKey as PtwTypeKey],
      {
        // Roles only, from the permit: a lift by another company reads no name.
        team: permit.teamRoles.map((role) => ({ role: role as PtwTeamRole })),
        inductionAttested: permit.inductionAttested,
        files: new Set(
          Object.entries(permit.files)
            .filter(([, id]) => available.has(id))
            .map(([role]) => role as PtwFileRole),
        ),
        readings: readings.map((reading) => ({
          kind: reading.kind as PtwReadingKind,
          value: reading.value,
          withinLimit: reading.withinLimit,
          takenAt: reading.takenAt,
        })),
        limits: effectiveLimits(
          limits.filter((limit) => !limit.own),
          limits.filter((limit) => limit.own),
        ),
        unacknowledgedConflicts: conflicts.filter((one) => !one.acknowledged).length,
        // A renewal asks for the confirmations of the running period; a lift, of the stop.
        confirmedSince: later(phase === 'renew' ? periodStart : null, permit.suspendedAt),
      },
      now,
    );
  }
}

const later = (one: Date | null, other: Date | null): Date | null => {
  if (one === null) return other;
  return other !== null && other > one ? other : one;
};
