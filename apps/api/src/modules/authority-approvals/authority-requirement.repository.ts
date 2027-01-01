import {
  type ExistingRequirement,
  type NewRequirement,
  OBTAINER_PARTY_TYPES,
  predicateSchema,
  REQUIREMENT_STATUSES,
  type RequirementChange,
} from '@pm/rules';
import { and, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  authorityRequirements,
  REQUIREMENT_APPLICABILITIES,
  REQUIREMENT_DECISIONS,
} from './authority-requirements.schema.js';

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

export type RequirementRowCopy = Omit<Extract<RequirementChange, { kind: 'recopy' }>, 'kind'>;

/** The columns the generator or a person can change, as audited before and after. */
export type RequirementState = Pick<
  ExistingRequirement,
  'decision' | 'ruleWithdrawnOn' | 'applicability' | 'obtainedByOrgId'
>;

/** One row an update really changed. */
export interface RowChange {
  readonly id: string;
  readonly before: RequirementState;
  readonly after: RequirementState;
}

/** What the generator needs from storage. A test supplies an in-memory one. */
export interface RequirementStore {
  lockProject(tx: TenantTransaction, projectId: string): Promise<void>;
  list(tx: TenantTransaction, projectId: string): Promise<readonly StoredRequirement[]>;
  insert(tx: TenantTransaction, input: InsertRequirement): Promise<string>;
  update(
    tx: TenantTransaction,
    projectId: string,
    change: RequirementRowUpdate,
  ): Promise<readonly RowChange[]>;
  recopy(
    tx: TenantTransaction,
    projectId: string,
    copy: RequirementRowCopy,
  ): Promise<readonly RowChange[]>;
  withdraw(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly RowChange[]>;
  flagWithdrawn(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
    on: string,
  ): Promise<readonly RowChange[]>;
  reinstate(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly RowChange[]>;
}

/**
 * Storage of `authority_requirements`. Every method takes the caller's scoped transaction (opened
 * with `withScope` for the project), so the WSH policy limits each statement to that tenant and
 * project. Nothing here deletes a row: the generator never does.
 *
 * A person may answer or waive a row between the generator's read and its write. Each update
 * therefore repeats its precondition in the `where`, so it never overwrites that decision, and
 * returns the rows it really changed, before and after.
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
        ruleStatus: authorityRequirements.ruleStatus,
        appliesWhen: authorityRequirements.appliesWhen,
        applicability: authorityRequirements.applicability,
        applicabilityBy: authorityRequirements.applicabilityBy,
        obtainedByPartyType: authorityRequirements.obtainedByPartyType,
        obtainedByOrgId: authorityRequirements.obtainedByOrgId,
        obtainedByReason: authorityRequirements.obtainedByReason,
        obtainedByAllowed: authorityRequirements.obtainedByAllowed,
        sourceTitle: authorityRequirements.sourceTitle,
        sourceUrl: authorityRequirements.sourceUrl,
        sourceVerified: authorityRequirements.sourceVerified,
      })
      .from(authorityRequirements)
      .where(eq(authorityRequirements.projectId, projectId));
    // The CHECK constraints keep these columns inside the unions: narrow here, once.
    return rows.map((row) => ({
      requirementKey: row.requirementKey,
      origin: row.origin === 'tenant' ? 'tenant' : 'rule_pack',
      ...toState(row),
      ruleStatus: oneOfList(REQUIREMENT_STATUSES, row.ruleStatus),
      // Stored JSON is read back through the schema: a malformed copy stops the run.
      appliesWhen: z.array(predicateSchema).parse(row.appliesWhen),
      applicabilityBy: row.applicabilityBy,
      obtainedByPartyType: oneOfList(OBTAINER_PARTY_TYPES, row.obtainedByPartyType),
      obtainedByReason: row.obtainedByReason,
      obtainedByAllowed: row.obtainedByAllowed.map((type) => oneOfList(OBTAINER_PARTY_TYPES, type)),
      source:
        row.sourceTitle === null || row.sourceUrl === null
          ? null
          : { title: row.sourceTitle, url: row.sourceUrl, verified: row.sourceVerified },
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
      appliesWhen: row.appliesWhen,
      applicability: row.applicability,
      obtainedByPartyType: row.obtainedByPartyType,
      obtainedByAllowed: [...row.obtainedByAllowed],
      obtainedByOrgId: row.obtainedByOrgId,
      packId: row.pin.packId,
      packVersion: row.pin.packVersion,
      packContentHash: row.pin.packContentHash,
      sourceTitle: row.source.title,
      sourceUrl: row.source.url,
      sourceVerified: row.source.verified,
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
  ): Promise<readonly RowChange[]> {
    const { applicability, obtainedByOrgId } = change;
    const set: { applicability?: SQL; applicabilityReason?: SQL; obtainedByOrgId?: SQL } = {};
    const differs: (SQL | undefined)[] = [];
    if (applicability !== undefined) {
      const column = authorityRequirements.applicability;
      const free = isNull(authorityRequirements.applicabilityBy);
      set.applicability = sql`case when ${free} then ${applicability} else ${column} end`;
      differs.push(and(free, ne(column, applicability)));
      // An item that applies again no longer carries why it left its gate.
      if (applicability !== 'not_applicable') {
        const reason = authorityRequirements.applicabilityReason;
        set.applicabilityReason = sql`case when ${free} then null else ${reason} end`;
      }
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

  recopy(
    tx: TenantTransaction,
    projectId: string,
    { requirementKey, source, obtainedByAllowed }: RequirementRowCopy,
  ): Promise<readonly RowChange[]> {
    return this.updateRulePackRows(
      tx,
      projectId,
      [requirementKey],
      {
        sourceTitle: source.title,
        sourceUrl: source.url,
        sourceVerified: source.verified,
        obtainedByAllowed: [...obtainedByAllowed],
      },
      undefined,
    );
  }

  /** Withdraws rule-pack rows whose entry left the pack. A row waived meanwhile is left alone. */
  withdraw(
    tx: TenantTransaction,
    projectId: string,
    keys: readonly string[],
  ): Promise<readonly RowChange[]> {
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
  ): Promise<readonly RowChange[]> {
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
  ): Promise<readonly RowChange[]> {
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
    set: Partial<Record<string, SQL | string | string[] | boolean | null>>,
    onlyWhere: SQL | undefined,
  ): Promise<readonly RowChange[]> {
    if (keys.length === 0) return [];
    const state = {
      id: authorityRequirements.id,
      decision: authorityRequirements.decision,
      ruleWithdrawnOn: authorityRequirements.ruleWithdrawnOn,
      applicability: authorityRequirements.applicability,
      obtainedByOrgId: authorityRequirements.obtainedByOrgId,
    };
    // Lock the rows that still qualify first, so `before` is what this update really replaced.
    const locked = await tx
      .select(state)
      .from(authorityRequirements)
      .where(
        and(
          eq(authorityRequirements.projectId, projectId),
          eq(authorityRequirements.origin, 'rule_pack'),
          inArray(authorityRequirements.requirementKey, [...keys]),
          onlyWhere,
        ),
      )
      .for('update');
    if (locked.length === 0) return [];
    const before = new Map(locked.map((row) => [row.id, toState(row)]));
    const updated = await tx
      .update(authorityRequirements)
      .set({ ...set, updatedAt: sql`now()` })
      .where(inArray(authorityRequirements.id, [...before.keys()]))
      .returning(state);
    return updated.map((row) => {
      const previous = before.get(row.id);
      if (previous === undefined) throw new Error('An update returned a row it did not lock.');
      return { id: row.id, before: previous, after: toState(row) };
    });
  }
}

/** The CHECK constraints keep these columns inside their lists: narrow here, once. */
function toState(row: {
  readonly decision: string;
  readonly ruleWithdrawnOn: string | null;
  readonly applicability: string;
  readonly obtainedByOrgId: string | null;
}): RequirementState {
  return {
    decision: oneOfList(REQUIREMENT_DECISIONS, row.decision),
    ruleWithdrawnOn: row.ruleWithdrawnOn,
    applicability: oneOfList(REQUIREMENT_APPLICABILITIES, row.applicability),
    obtainedByOrgId: row.obtainedByOrgId,
  };
}

/** A value outside its list is a broken schema, so it stops the run. */
function oneOfList<T extends string>(values: readonly T[], value: string): T {
  const found = values.find((candidate) => candidate === value);
  if (found === undefined) throw new Error(`Unexpected stored value "${value}".`);
  return found;
}
