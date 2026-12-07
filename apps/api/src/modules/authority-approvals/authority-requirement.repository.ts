import type { ExistingRequirement, NewRequirement } from '@pm/rules';
import { and, eq, inArray, sql } from 'drizzle-orm';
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

/** What the generator needs from storage. A test supplies an in-memory one. */
export interface RequirementStore {
  lockProject(tx: TenantTransaction, projectId: string): Promise<void>;
  list(tx: TenantTransaction, projectId: string): Promise<readonly StoredRequirement[]>;
  insert(tx: TenantTransaction, input: InsertRequirement): Promise<void>;
  withdraw(tx: TenantTransaction, projectId: string, keys: readonly string[]): Promise<void>;
  flagWithdrawn(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    on: string,
  ): Promise<void>;
  reinstate(tx: TenantTransaction, projectId: string, keys: readonly string[]): Promise<void>;
}

/**
 * Storage of `authority_requirements`. Every method takes the caller's scoped transaction (opened
 * with `withScope` for the project), so the WSH policy limits each statement to that tenant and
 * project. Nothing here deletes a row: the generator never does.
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
    }));
  }

  async insert(tx: TenantTransaction, input: InsertRequirement): Promise<void> {
    const { row } = input;
    await tx.insert(authorityRequirements).values({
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
  }

  /** Withdraws rule-pack rows whose entry left the pack and that have nothing attached. */
  async withdraw(tx: TenantTransaction, projectId: string, keys: readonly string[]): Promise<void> {
    await this.updateRulePackRows(tx, projectId, keys, { decision: 'withdrawn' });
  }

  /** Flags rows whose entry left the pack but that have evidence: the row stays, with the day it left. */
  async flagWithdrawn(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    on: string,
  ): Promise<void> {
    await this.updateRulePackRows(tx, projectId, keys, { ruleWithdrawnOn: on });
  }

  /** The entry is back: clear a generator withdrawal and flag. */
  async reinstate(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<void> {
    await this.updateRulePackRows(tx, projectId, keys, { decision: 'open', ruleWithdrawnOn: null });
  }

  private async updateRulePackRows(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    set: { decision?: 'open' | 'withdrawn'; ruleWithdrawnOn?: string | null },
  ): Promise<void> {
    if (keys.length === 0) return;
    await tx
      .update(authorityRequirements)
      .set({ ...set, updatedAt: sql`now()` })
      .where(
        and(
          eq(authorityRequirements.projectId, projectId),
          eq(authorityRequirements.origin, 'rule_pack'),
          inArray(authorityRequirements.requirementKey, [...keys]),
        ),
      );
  }
}
