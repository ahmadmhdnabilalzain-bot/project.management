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
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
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
  /** Rows whose applicability or obtaining organisation followed a change on the project. */
  readonly updated: number;
  readonly withdrawn: number;
  readonly flagged: number;
  readonly reinstated: number;
  /** The rule-pack entries in force. Zero means no pack covers the jurisdiction (coverage `none`). */
  readonly rulesInForce: number;
  /** No rules in force, so the project's rows were neither withdrawn nor flagged. */
  readonly withdrawalSkipped: boolean;
}

/**
 * Derives a project's authority requirements from the rule pack and writes them (authority design
 * §2.4, "The generator"). Deterministic, additive and idempotent: running it twice changes nothing
 * the second time, an existing row keeps its evidence and what a person answered, and it never
 * deletes. A run that changes something writes one `authority_requirement.generated` audit event in
 * the same transaction (design §9.2).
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
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: () => Date,
    private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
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

    const insertedIds: string[] = [];
    const updatedIds: string[] = [];
    for (const change of changes) {
      if (change.kind !== 'insert') continue;
      // One at a time and in plan order, so the numbers follow the stage order of the plan.
      const number = await this.numbering.allocateNumber(tx, {
        projectId,
        series: REQUIREMENT_SERIES,
      });
      insertedIds.push(
        await this.repository.insert(tx, {
          tenantId,
          projectId,
          ref: number.formatted,
          seq: number.value,
          row: change.row,
        }),
      );
    }
    const keysOf = (kind: 'withdraw' | 'reinstate'): string[] =>
      changes.flatMap((change) => (change.kind === kind ? [change.requirementKey] : []));
    const withdrawnIds = await this.repository.withdraw(tx, projectId, keysOf('withdraw'));
    const reinstatedIds = await this.repository.reinstate(tx, projectId, keysOf('reinstate'));
    // After the reinstatements, so a returned row is open again when its answers are recomputed.
    for (const change of changes) {
      if (change.kind !== 'update') continue;
      updatedIds.push(...(await this.repository.update(tx, projectId, change)));
    }
    const flagged = changes.flatMap((change) => (change.kind === 'flag_withdrawn' ? [change] : []));
    const flaggedIds: string[] = [];
    for (const [on, group] of Map.groupBy(flagged, (change) => change.on)) {
      const keys = group.map((change) => change.requirementKey);
      flaggedIds.push(...(await this.repository.flagWithdrawn(tx, projectId, keys, on)));
    }

    const keptRows = rules.length === 0 ? stored.filter((row) => row.origin === 'rule_pack') : [];
    const requirementIds = {
      inserted: insertedIds,
      updated: updatedIds,
      withdrawn: [...withdrawnIds],
      flagged: flaggedIds,
      reinstated: [...reinstatedIds],
    };
    const counts = {
      inserted: insertedIds.length,
      updated: updatedIds.length,
      withdrawn: withdrawnIds.length,
      flagged: flaggedIds.length,
      reinstated: reinstatedIds.length,
    };
    const result = {
      ...counts,
      rulesInForce: rules.length,
      withdrawalSkipped: keptRows.length > 0,
    };
    if (result.withdrawalSkipped) {
      this.logger.warn(
        { tenantId, projectId, keptRows: keptRows.length },
        'No authority rules in force: existing requirements were kept, not withdrawn',
      );
    }
    if (Object.values(counts).some((count) => count > 0)) {
      // The writer stores only a hash of `after`. The log line below carries the same ids.
      await this.audit.record(tx, {
        actorType: 'system',
        action: 'authority_requirement.generated',
        recordType: 'project',
        recordId: projectId,
        after: { ...counts, requirementIds },
      });
    }
    // Counts and ids only, never titles or answers (Standards §5).
    this.logger.info(
      { tenantId, projectId, ...result, requirementIds },
      'Authority requirements refreshed',
    );
    return result;
  }
}
