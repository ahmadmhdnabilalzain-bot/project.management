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
import {
  REQUIREMENT_SERIES,
  type RequirementState,
  type RequirementStore,
  type RowChange,
} from './authority-requirement.repository.js';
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

/** Told, in the run's transaction, which rows changed applicability, obtainer or decision. */
export type OnRequirementsMoved = (ids: readonly string[]) => Promise<void>;

/**
 * Derives a project's authority requirements from the rule pack and writes them (authority design
 * §2.4, "The generator"). Deterministic, additive and idempotent: running it twice changes nothing
 * the second time, an existing row keeps its evidence and what a person answered, and it never
 * deletes. A run that changes something writes an `authority_requirement.generated` audit event for
 * each changed row and one for the run, in the same transaction (design §9.2).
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

  /** The keys a refresh with these facts would stop asking for. Nothing is written. */
  async wouldDrop(tx: TenantTransaction, input: RefreshRequirementsInput): Promise<string[]> {
    const rules = loadRuleRequirements(this.registry, {
      jurisdiction: input.jurisdiction,
      at: toUaeCalendarDate(this.clock()),
    });
    const changes = await this.plan(tx, input, rules);
    return changes.flatMap((change) =>
      change.kind === 'withdraw' ||
      (change.kind === 'update' && change.applicability === 'not_applicable')
        ? [change.requirementKey]
        : [],
    );
  }

  private async plan(
    tx: TenantTransaction,
    input: RefreshRequirementsInput,
    rules: ReturnType<typeof loadRuleRequirements>,
  ) {
    const stored = await this.repository.list(tx, input.projectId);
    const withEvidence = await this.evidence.requirementKeysWithEvidence(tx, input.projectId);
    return deriveRequirementChanges({
      rules,
      attributes: input.attributes,
      organisationsByPartyType: input.organisationsByPartyType,
      existing: stored.map((row) => ({
        ...row,
        hasEvidence: withEvidence.has(row.requirementKey),
      })),
      today: toUaeCalendarDate(this.clock()),
    });
  }

  async refresh(
    tx: TenantTransaction,
    input: RefreshRequirementsInput,
    onMoved?: OnRequirementsMoved,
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
    const changes = await this.plan(tx, input, rules);
    // Net state per row: a row reinstated and then recomputed is one change and one audit event.
    const audited = new Map<string, { before?: RequirementState; after: RequirementState }>();
    const record = (rows: readonly RowChange[]): string[] =>
      rows.map(({ id, before, after }) => {
        const earlier = audited.get(id);
        audited.set(id, { before: earlier?.before ?? before, after });
        return id;
      });

    const insertedIds: string[] = [];
    for (const change of changes) {
      if (change.kind !== 'insert') continue;
      // One at a time and in plan order, so the numbers follow the stage order of the plan.
      const number = await this.numbering.allocateNumber(tx, {
        projectId,
        series: REQUIREMENT_SERIES,
      });
      const id = await this.repository.insert(tx, {
        tenantId,
        projectId,
        ref: number.formatted,
        seq: number.value,
        row: change.row,
      });
      const { applicability, obtainedByOrgId } = change.row;
      audited.set(id, {
        after: { decision: 'open', ruleWithdrawnOn: null, applicability, obtainedByOrgId },
      });
      insertedIds.push(id);
    }
    const keysOf = (kind: 'withdraw' | 'reinstate'): string[] =>
      changes.flatMap((change) => (change.kind === kind ? [change.requirementKey] : []));
    const withdrawnIds = record(await this.repository.withdraw(tx, projectId, keysOf('withdraw')));
    const reinstatedIds = record(
      await this.repository.reinstate(tx, projectId, keysOf('reinstate')),
    );
    // After the reinstatements, so a returned row is open again when its answers are recomputed.
    const changed = new Set<string>();
    for (const change of changes) {
      if (change.kind !== 'update' && change.kind !== 'recopy') continue;
      const rows =
        change.kind === 'update'
          ? await this.repository.update(tx, projectId, change)
          : await this.repository.recopy(tx, projectId, change);
      for (const id of record(rows)) changed.add(id);
    }
    const updatedIds = [...changed];
    const flagged = changes.flatMap((change) => (change.kind === 'flag_withdrawn' ? [change] : []));
    const flaggedIds: string[] = [];
    for (const [on, group] of Map.groupBy(flagged, (change) => change.on)) {
      const keys = group.map((change) => change.requirementKey);
      flaggedIds.push(...record(await this.repository.flagWithdrawn(tx, projectId, keys, on)));
    }

    const keptRows = rules.length === 0 ? stored.filter((row) => row.origin === 'rule_pack') : [];
    const requirementIds = {
      inserted: insertedIds,
      updated: updatedIds,
      withdrawn: withdrawnIds,
      flagged: flaggedIds,
      reinstated: reinstatedIds,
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
    for (const [recordId, { before, after }] of audited) {
      await this.audit.record(tx, {
        actorType: 'system',
        action: 'authority_requirement.generated',
        recordType: 'authority_requirement',
        recordId,
        ...(before === undefined ? {} : { before }),
        after,
      });
    }
    if (audited.size > 0) {
      // The writer stores only hashes. The log line below carries the same ids.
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
    const movedIds = [...audited].flatMap(([id, { before, after }]) =>
      before !== undefined &&
      (before.applicability !== after.applicability ||
        before.obtainedByOrgId !== after.obtainedByOrgId ||
        before.decision !== after.decision)
        ? [id]
        : [],
    );
    await onMoved?.(movedIds);
    return result;
  }
}
