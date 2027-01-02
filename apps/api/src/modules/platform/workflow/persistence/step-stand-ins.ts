import { dubaiDateOf } from '../../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { type Clock, systemClock } from '../../../../platform/events/clock.js';
import { delegatesOf } from '../domain/delegation.js';
import type { Candidate } from '../domain/state.js';
import { DelegationRepository } from './delegation-repository.js';

/**
 * Who stands in today for a step's people, for a module that shows what a person may do from the
 * candidates it read itself. The engine still judges every act; a sender never passes a step on.
 */
export class StepStandIns {
  constructor(
    private readonly delegations: Pick<
      DelegationRepository,
      'inForce'
    > = new DelegationRepository(),
    private readonly clock: Clock = systemClock,
  ) {}

  async of(
    tx: TenantTransaction,
    step: {
      readonly templateKey: string;
      readonly candidates: readonly Candidate[];
      readonly submitterIds: readonly string[];
      /** Who of a company could take the step now; only their delegates stand in (R-7). */
      readonly eligibleNow: (organisationId: string) => Promise<readonly string[]>;
    },
  ): Promise<readonly string[]> {
    const isBarred = (userId: string): boolean => step.submitterIds.includes(userId);
    const today = dubaiDateOf(this.clock.now());
    const found: string[] = [];
    for (const organisationId of new Set(step.candidates.map((c) => c.organisationId))) {
      const links = await this.delegations.inForce(tx, organisationId, today, step.templateKey);
      if (links.length === 0) continue;
      const eligible = new Set(await step.eligibleNow(organisationId));
      for (const candidate of step.candidates) {
        const { userId } = candidate;
        // Who may not decide in their own name lends nothing either.
        if (
          candidate.organisationId === organisationId &&
          eligible.has(userId) &&
          !isBarred(userId)
        ) {
          found.push(...delegatesOf(links, userId, isBarred));
        }
      }
    }
    return found;
  }

  /**
   * `of`, permission by permission: what each stand-in is lent by the people they stand in for.
   * Nobody lends what they may no longer do, and a person named on the step needs no loan.
   */
  async lending(
    tx: TenantTransaction,
    step: {
      readonly templateKey: string;
      readonly candidates: readonly Candidate[];
      readonly submitterIds: readonly string[];
      readonly permissions: Iterable<string>;
      readonly eligibleNow: (
        organisationId: string,
        permission: string,
      ) => Promise<readonly string[]>;
    },
  ): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    const named = new Set(step.candidates.map((candidate) => candidate.userId));
    const lent = new Map<string, Set<string>>();
    for (const permission of new Set(step.permissions)) {
      const standIns = await this.of(tx, {
        ...step,
        eligibleNow: (organisationId) => step.eligibleNow(organisationId, permission),
      });
      for (const userId of standIns.filter((id) => !named.has(id))) {
        lent.set(userId, (lent.get(userId) ?? new Set()).add(permission));
      }
    }
    return lent;
  }
}
