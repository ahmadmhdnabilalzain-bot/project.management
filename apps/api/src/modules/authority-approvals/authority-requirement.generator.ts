import {
  deriveRequirementChanges,
  type Jurisdiction,
  loadRuleRequirements,
  type ObtainerPartyType,
  type ProjectAttributes,
  type RuleRegistry,
  toUaeCalendarDate,
} from '@pm/rules';
import type { PinoLogger } from 'nestjs-pino';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { NumberingService } from '../../platform/numbering/numbering.service.js';
import { type RequirementStore, REQUIREMENT_SERIES } from './authority-requirement.repository.js';
import type { RequirementEvidenceProbe } from './requirement-evidence.js';

export interface RefreshRequirementsInput {
  readonly tenantId: string;
  readonly projectId: string;
  /** The building authority's jurisdiction, as the host set it (design §13.4). */
  readonly jurisdiction: Jurisdiction;
  readonly attributes: ProjectAttributes;
  /** The project's organisations by party type, from `ParticipantDirectory.orgsByPartyType`. */
  readonly organisationsByPartyType: Readonly<
    Partial<Record<ObtainerPartyType, readonly string[]>>
  >;
}

export interface RefreshRequirementsResult {
  readonly inserted: number;
  readonly withdrawn: number;
  readonly flagged: number;
  readonly reinstated: number;
  /** The rule-pack entries in force. Zero means no pack covers the jurisdiction (coverage `none`). */
  readonly rulesInForce: number;
}

/**
 * Derives a project's authority requirements from the rule pack and writes them (authority design
 * §2.4, "The generator"). Deterministic, additive and idempotent: running it twice changes nothing
 * the second time, an existing row keeps its answers and evidence, and it never deletes.
 *
 * Runs inside the caller's transaction, opened with `withScope` for the project: the numbers come
 * from `NumberingService` in that same transaction (gap-free, rolled back with it) and the WSH
 * policy limits every statement to the project. A per-project advisory lock serialises two runs.
 *
 * In a production context the registry refuses an unverified pack (`RULE_PACK_UNVERIFIED`), so a
 * demo or candidate pack never produces a real project's requirements.
 */
export class AuthorityRequirementGenerator {
  constructor(
    private readonly registry: RuleRegistry,
    private readonly repository: RequirementStore,
    private readonly numbering: Pick<NumberingService, 'allocateNumber'>,
    private readonly evidence: RequirementEvidenceProbe,
    private readonly clock: () => Date,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async refresh(
    tx: TenantTransaction,
    input: RefreshRequirementsInput,
  ): Promise<RefreshRequirementsResult> {
    const { tenantId, projectId } = input;
    const today = toUaeCalendarDate(this.clock());
    // Expensive and pure work first, before the lock (leader ruling, section 6 "Deadlines").
    const rules = loadRuleRequirements(this.registry, {
      jurisdiction: input.jurisdiction,
      at: today,
    });

    await this.repository.lockProject(tx, projectId);
    const stored = await this.repository.list(tx, projectId);
    const withEvidence = await this.evidence.requirementKeysWithEvidence(tx, projectId);
    const changes = deriveRequirementChanges({
      rules,
      attributes: input.attributes,
      organisationsByPartyType: input.organisationsByPartyType,
      existing: stored.map((row) => ({
        ...row,
        hasEvidence: withEvidence.has(row.requirementKey),
      })),
      today,
    });

    const keysOf = (kind: 'withdraw' | 'flag_withdrawn' | 'reinstate'): string[] =>
      changes.flatMap((change) => (change.kind === kind ? [change.requirementKey] : []));
    let inserted = 0;
    for (const change of changes) {
      if (change.kind !== 'insert') continue;
      // One at a time and in plan order, so the numbers follow the stage order of the plan.
      const number = await this.numbering.allocateNumber(tx, {
        projectId,
        series: REQUIREMENT_SERIES,
      });
      await this.repository.insert(tx, {
        tenantId,
        projectId,
        ref: number.formatted,
        seq: number.value,
        row: change.row,
      });
      inserted += 1;
    }
    const withdrawn = keysOf('withdraw');
    const reinstated = keysOf('reinstate');
    const flagged = changes.flatMap((change) => (change.kind === 'flag_withdrawn' ? [change] : []));
    await this.repository.withdraw(tx, projectId, withdrawn);
    await this.repository.reinstate(tx, projectId, reinstated);
    for (const group of Map.groupBy(flagged, (change) => change.on)) {
      await this.repository.flagWithdrawn(
        tx,
        projectId,
        group[1].map((change) => change.requirementKey),
        group[0],
      );
    }

    const result = {
      inserted,
      withdrawn: withdrawn.length,
      flagged: flagged.length,
      reinstated: reinstated.length,
      rulesInForce: rules.length,
    };
    // Counts and ids only, never titles or answers (Standards §5).
    this.logger.info({ tenantId, projectId, ...result }, 'Authority requirements refreshed');
    return result;
  }
}
