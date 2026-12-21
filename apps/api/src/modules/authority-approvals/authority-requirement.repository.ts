import {
  type ExistingRequirement,
  type NewRequirement,
  OBTAINER_PARTY_TYPES,
  type RequirementChange,
} from '@pm/rules';
import { and, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { authorityRequirements } from './authority-requirements.schema.js';

/** `ARQ`: the record series of an authority requirement (design §2.1). */
export const REQUIREMENT_SERIES = 'ARQ';

/** What the generator needs from a stored row, minus evidence (that comes from the evidence probe). */
export type StoredRequirement = Omit<ExistingRequirement, 'hasEvidence'>;

export interface InsertRequirement {
  readonly tenantId: string;
  readonly projectId: string;
  readonly ref: string;
  readonly seq: number;
  readonly row: NewRequirement;
}

/** The columns a rerun may change on one row. */
export type RequirementRowUpdate = Omit<Extract<RequirementChange, { kind: 'update' }>, 'kind'>;

/** What the generator needs from storage. A test supplies an in-memory one. */
export interface RequirementStore {
  lockProject(tx: TenantTransaction, projectId: string): Promise<void>;
  list(tx: TenantTransaction, projectId: string): Promise<readonly StoredRequirement[]>;
  insert(tx: TenantTransaction, input: InsertRequirement): Promise<string>;
  update(
    tx: TenantTransaction,
    projectId: string,
    change: RequirementRowUpdate,
  ): Promise<readonly string[]>;
  withdraw(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly string[]>;
  flagWithdrawn(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    on: string,
  ): Promise<readonly string[]>;
  reinstate(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly string[]>;
}

/**
 * Storage of `authority_requirements`. Every method takes the caller's scoped transaction (opened
 * with `withScope` for the project), so the WSH policy limits each statement to that tenant and
 * project. Nothing here deletes a row: the generator never does.
 *
 * A person may answer or waive a row between the generator's read and its write. Each update
 * therefore repeats its precondition in the `where`, so it never overwrites that decision, and
 * returns the ids it really changed.
 */
export class AuthorityRequirementRepository implements RequirementStore {
  /**
   * One generator run per project at a time. The advisory lock is transaction-scoped, so it is
   * released on commit or rollback, and a second run waits instead of failing on the unique key.
   */
  async lockProject(tx: TenantTransaction, projectId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`authority_requirements:${projectId}`}, 0))`,
    );
  }

  async list(tx: TenantTransaction, projectId: string): Promise<readonly StoredRequirement[]> {
    const rows = await tx
      .select({
        requirementKey: authorityRequirements.requirementKey,
        origin: authorityRequirements.origin,
        decision: authorityRequirements.decision,
        ruleWithdrawnOn: authorityRequirements.ruleWithdrawnOn,
        applicability: authorityRequirements.applicability,
        applicabilityBy: authorityRequirements.applicabilityBy,
        obtainedByPartyType: authorityRequirements.obtainedByPartyType,
        obtainedByOrgId: authorityRequirements.obtainedByOrgId,
        obtainedByReason: authorityRequirements.obtainedByReason,
      })
      .from(authorityRequirements)
      .where(eq(authorityRequirements.projectId, projectId));
    // The CHECK constraints keep these columns inside the unions: narrow here, once.
    return rows.map((row) => ({
      requirementKey: row.requirementKey,
      origin: row.origin === 'tenant' ? 'tenant' : 'rule_pack',
      decision:
        row.decision === 'waived' ? 'waived' : row.decision === 'withdrawn' ? 'withdrawn' : 'open',
      ruleWithdrawnOn: row.ruleWithdrawnOn,
      applicability:
        row.applicability === 'applies' || row.applicability === 'not_applicable'
          ? row.applicability
          : 'unanswered',
      applicabilityBy: row.applicabilityBy,
      obtainedByPartyType: toPartyType(row.obtainedByPartyType),
      obtainedByOrgId: row.obtainedByOrgId,
      obtainedByReason: row.obtainedByReason,
    }));
  }

  async insert(tx: TenantTransaction, input: InsertRequirement): Promise<string> {
    const { row } = input;
    const inserted = tx.insert(authorityRequirements).values({
      tenantId: input.tenantId,
      projectId: input.projectId,
      ref: input.ref,
      seq: input.seq,
      requirementKey: row.requirementKey,
      origin: row.origin,
      titleEn: row.titleEn,
      titleAr: row.titleAr,
      authorityKey: row.authorityKey,
      serviceKey: row.serviceKey,
      kind: row.kind,
      evidenceKind: row.evidenceKind,
      stage: row.stage,
      gateKey: row.gateKey,
      ruleStatus: row.ruleStatus,
      referenceRequired: row.referenceRequired,
      needsAcceptance: row.needsAcceptance,
      validityMonths: row.validityMonths,
      dependsOnKeys: [...row.dependsOnKeys],
      applicability: row.applicability,
      obtainedByPartyType: row.obtainedByPartyType,
      obtainedByOrgId: row.obtainedByOrgId,
      packId: row.pin.packId,
      packVersion: row.pin.packVersion,
      packContentHash: row.pin.packContentHash,
    });
    const [created] = await inserted.returning({ id: authorityRequirements.id });
    if (created === undefined) throw new Error('The insert of a requirement returned no row.');
    return created.id;
  }

  /**
   * Applies what a rerun recomputed. Each column changes only while no person has decided it, the
   * row is not waived, and something differs, so a no-op never grows `row_version`.
   */
  async update(
    tx: TenantTransaction,
    projectId: string,
    change: RequirementRowUpdate,
  ): Promise<readonly string[]> {
    const { applicability, obtainedByOrgId } = change;
    const set: { applicability?: SQL; obtainedByOrgId?: SQL } = {};
    const differs: (SQL | undefined)[] = [];
    if (applicability !== undefined) {
      const column = authorityRequirements.applicability;
      const free = isNull(authorityRequirements.applicabilityBy);
      set.applicability = sql`case when ${free} then ${applicability} else ${column} end`;
      differs.push(and(free, ne(column, applicability)));
    }
    if (obtainedByOrgId !== undefined) {
      const column = authorityRequirements.obtainedByOrgId;
      const free = isNull(authorityRequirements.obtainedByReason);
      set.obtainedByOrgId = sql`case when ${free} then ${obtainedByOrgId}::uuid else ${column} end`;
      differs.push(and(free, sql`${column} is distinct from ${obtainedByOrgId}::uuid`));
    }
    if (differs.length === 0) return [];
    return this.updateRulePackRows(
      tx,
      projectId,
      [change.requirementKey],
      set,
      and(ne(authorityRequirements.decision, 'waived'), or(...differs)),
    );
  }

  /** Withdraws rule-pack rows whose entry left the pack. A row waived meanwhile is left alone. */
  withdraw(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly string[]> {
    return this.updateRulePackRows(
      tx,
      projectId,
      keys,
      { decision: 'withdrawn' },
      eq(authorityRequirements.decision, 'open'),
    );
  }

  /** Flags rows whose entry left the pack but that have evidence: the row stays, with the day it left. */
  flagWithdrawn(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    on: string,
  ): Promise<readonly string[]> {
    return this.updateRulePackRows(
      tx,
      projectId,
      keys,
      { ruleWithdrawnOn: on },
      isNull(authorityRequirements.ruleWithdrawnOn),
    );
  }

  /** The entry is back: clear the flag, and reopen a generator withdrawal. A waiver stays. */
  reinstate(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly string[]> {
    const { decision, ruleWithdrawnOn } = authorityRequirements;
    return this.updateRulePackRows(
      tx,
      projectId,
      keys,
      {
        decision: sql`case when ${decision} = 'withdrawn' then 'open' else ${decision} end`,
        ruleWithdrawnOn: null,
      },
      or(eq(decision, 'withdrawn'), isNotNull(ruleWithdrawnOn)),
    );
  }

  private async updateRulePackRows(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    set: Record<string, SQL | string | null>,
    onlyWhere: SQL | undefined,
  ): Promise<readonly string[]> {
    if (keys.length === 0) return [];
    const rows = await tx
      .update(authorityRequirements)
      .set({ ...set, updatedAt: sql`now()` })
      .where(
        and(
          eq(authorityRequirements.projectId, projectId),
          eq(authorityRequirements.origin, 'rule_pack'),
          inArray(authorityRequirements.requirementKey, [...keys]),
          onlyWhere,
        ),
      )
      .returning({ id: authorityRequirements.id });
    return rows.map((row) => row.id);
  }
}

/** The CHECK constraint keeps the column inside the list: a value outside it is a broken schema. */
function toPartyType(value: string): ExistingRequirement['obtainedByPartyType'] {
  const partyType = OBTAINER_PARTY_TYPES.find((candidate) => candidate === value);
  if (partyType === undefined) throw new Error(`Unknown obtainer party type "${value}".`);
  return partyType;
}
