import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AuditWriter } from '../audit/audit-writer.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import {
  GRANT_ROLES,
  GRT_RECORD_TYPE_PATTERN,
  type GrantRole,
  type SystemWriter,
} from './grant-roles.js';
import {
  RECORD_GRANT_REASONS,
  RecordGrantError,
  toRecordGrantError,
} from './record-grant.errors.js';

/** Audit action codes of the two grant operations. */
export const GRANT_AUDIT_ACTIONS = {
  grant: 'record_grant.add',
  revoke: 'record_grant.revoke',
  handOver: 'record_grant.hand_over',
} as const;

const grantInputSchema = z.object({
  recordType: z.string().regex(GRT_RECORD_TYPE_PATTERN),
  recordId: z.uuid(),
  orgId: z.uuid(),
  grantRole: z.enum(GRANT_ROLES),
});
const revokeInputSchema = grantInputSchema.omit({ grantRole: true });
const stepGrantInputSchema = z.object({
  stepId: z.uuid(),
  recordType: z.string().regex(GRT_RECORD_TYPE_PATTERN),
  recordId: z.uuid(),
});

const handOverInputSchema = z.object({
  /** The appointment that is ending: what the audit event is filed under. */
  participantId: z.uuid(),
  fromOrgId: z.uuid(),
  toOrgId: z.uuid(),
  reason: z.string().min(1),
});

export type HandOverRecordsInput = z.input<typeof handOverInputSchema>;

/** How many records of one type a company alone is responsible for. */
export interface HeldRecords {
  readonly recordType: string;
  readonly records: number;
}

export type GrantRecordAccessInput = z.input<typeof grantInputSchema>;
export type RevokeRecordAccessInput = z.input<typeof revokeInputSchema>;
export type OpenStepGrantInput = z.input<typeof stepGrantInputSchema>;

/** The user who acts. The organisation the user acts for comes from the transaction's scope. */
export interface GrantActor {
  readonly userId: string;
}

/** `changed` is false when the grant already existed (grant) or did not exist (revoke). */
export interface GrantResult {
  readonly recordType: string;
  readonly recordId: string;
  readonly orgId: string;
  readonly grantRole: GrantRole | null;
  readonly changed: boolean;
}

/**
 * The only way application code adds or removes a record grant. It calls the SECURITY DEFINER
 * functions `pm_grants.grant_record_access` and `pm_grants.revoke_record_access`, which take the
 * tenant, project and calling organisation from the transaction's settings (`withScope`), never
 * from an argument, and writes the audit event in the same transaction. A failure of either
 * aborts the caller's transaction, so no grant is ever unaudited.
 *
 * Insert the record first, WITHOUT `RETURNING`: the restrictive class policy hides a row from its
 * own inserting party until the originator grant exists, and `RETURNING` reads the row back
 * through that policy. Generate the id in application code, insert, then call `grant` for the
 * originator in the same transaction. The deferred trigger of the GRT table fails the commit if
 * that grant is missing.
 */
export class RecordGrantService {
  constructor(private readonly audit: AuditWriter) {}

  async grant(
    transaction: TenantTransaction,
    actor: GrantActor | 'system',
    input: GrantRecordAccessInput,
  ): Promise<GrantResult> {
    const parsed = parse(grantInputSchema, input);
    const changed = await call(
      transaction,
      sql`select pm_grants.grant_record_access(${parsed.recordType}::text, ${parsed.recordId}::uuid, ${parsed.orgId}::uuid, ${parsed.grantRole}::text) as changed`,
    );
    await this.audit.record(transaction, {
      ...(actor === 'system'
        ? { actorType: 'system' as const }
        : { actorType: 'user' as const, actorId: actor.userId }),
      action: GRANT_AUDIT_ACTIONS.grant,
      recordType: parsed.recordType,
      recordId: parsed.recordId,
      after: { orgId: parsed.orgId, grantRole: parsed.grantRole, changed },
    });
    return { ...parsed, changed };
  }

  /**
   * Shows a record under review to the company of an approval step that is open, as `reviewer`.
   * The database decides which company that is and whether this caller may pass the record on: it
   * must hold the record and be its originator, or a company that decided an earlier stage of this
   * cycle; for a part, it must hold the record under review too. Call it from the step-opened hook, in the transaction that opened the step. A decision
   * the timer deems passes `'workflow_timer'` as the actor.
   */
  async grantToOpenStep(
    transaction: TenantTransaction,
    actor: GrantActor | SystemWriter,
    input: OpenStepGrantInput,
  ): Promise<GrantResult> {
    const parsed = parse(stepGrantInputSchema, input);
    const row = await firstRow<{ o_org_id: string; o_changed: boolean }>(
      transaction,
      sql`select o_org_id, o_changed from pm_grants.grant_step_reviewer_access(${parsed.stepId}::uuid, ${parsed.recordType}::text, ${parsed.recordId}::uuid)`,
    );
    const result = {
      recordType: parsed.recordType,
      recordId: parsed.recordId,
      orgId: row.o_org_id,
      grantRole: 'reviewer',
      changed: row.o_changed,
    } as const;
    await this.audit.record(transaction, {
      ...(typeof actor === 'string'
        ? { actorType: 'system' as const }
        : { actorType: 'user' as const, actorId: actor.userId }),
      action: GRANT_AUDIT_ACTIONS.grant,
      recordType: parsed.recordType,
      recordId: parsed.recordId,
      after: { orgId: result.orgId, grantRole: 'reviewer', changed: result.changed },
    });
    return result;
  }

  /**
   * What `orgId` alone is responsible for on the project of the transaction, per record type. The
   * database answers the host organisation only.
   */
  /**
   * How many payment claims of `fromOrgId` the company `toOrgId` would not be given, because it is
   * no party of their contract. The host alone may ask.
   */
  async claimsStaying(
    transaction: TenantTransaction,
    fromOrgId: string,
    toOrgId: string,
  ): Promise<number> {
    const { claims } = await firstRow<{ claims: number }>(
      transaction,
      sql`select pm_grants.claims_staying(${fromOrgId}::uuid, ${toOrgId}::uuid)::int as claims`,
    );
    return claims;
  }

  async heldAlone(transaction: TenantTransaction, orgId: string): Promise<HeldRecords[]> {
    return heldRows(
      transaction,
      sql`select record_type, records::int as records from pm_grants.records_held_alone(${orgId}::uuid)`,
    );
  }

  /**
   * Makes `toOrgId` the originator of everything `fromOrgId` alone holds on the project and drops
   * the grants of `fromOrgId`. The caller is the host and `fromOrgId` is suspended. Writes one
   * audit event with the number of records.
   */
  async handOver(
    transaction: TenantTransaction,
    actor: GrantActor,
    input: HandOverRecordsInput,
  ): Promise<HeldRecords[]> {
    const parsed = parse(handOverInputSchema, input);
    const moved = await heldRows(
      transaction,
      sql`select record_type, records::int as records from pm_grants.hand_over_records(${parsed.fromOrgId}::uuid, ${parsed.toOrgId}::uuid)`,
    );
    await this.audit.record(transaction, {
      actorType: 'user',
      actorId: actor.userId,
      action: GRANT_AUDIT_ACTIONS.handOver,
      recordType: 'participant',
      recordId: parsed.participantId,
      before: { orgId: parsed.fromOrgId },
      after: {
        orgId: parsed.toOrgId,
        reason: parsed.reason,
        records: moved.reduce((total, each) => total + each.records, 0),
        byType: moved,
      },
    });
    return moved;
  }

  /**
   * The project's grant lock, alone: what a removal holds to the end of its transaction. A command
   * that removes a company takes it before its first audit entry, because every grant holds the
   * same lock shared and audits after it: the same order in both, so they cannot deadlock.
   */
  async lockProject(transaction: TenantTransaction): Promise<void> {
    await transaction.execute(sql`
      select pg_advisory_xact_lock(hashtextextended('pm.grants.project:'
        || current_setting('app.tenant_id')::uuid::text || ':'
        || current_setting('app.project_id')::uuid::text, 0))`);
  }

  async revoke(
    transaction: TenantTransaction,
    actor: GrantActor,
    input: RevokeRecordAccessInput,
  ): Promise<GrantResult> {
    const parsed = parse(revokeInputSchema, input);
    const changed = await call(
      transaction,
      sql`select pm_grants.revoke_record_access(${parsed.recordType}::text, ${parsed.recordId}::uuid, ${parsed.orgId}::uuid) as changed`,
    );
    await this.audit.record(transaction, {
      actorType: 'user',
      actorId: actor.userId,
      action: GRANT_AUDIT_ACTIONS.revoke,
      recordType: parsed.recordType,
      recordId: parsed.recordId,
      before: { orgId: parsed.orgId },
      after: { changed },
    });
    return { ...parsed, grantRole: null, changed };
  }
}

/** A malformed input is a caller bug, not user input: the module validated its own constants. */
function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new RecordGrantError(RECORD_GRANT_REASONS.invalidArgument, { cause: parsed.error });
  }
  return parsed.data;
}

async function call(
  transaction: TenantTransaction,
  statement: ReturnType<typeof sql>,
): Promise<boolean> {
  return (await firstRow<{ changed: boolean }>(transaction, statement)).changed;
}

async function heldRows(
  transaction: TenantTransaction,
  statement: ReturnType<typeof sql>,
): Promise<HeldRecords[]> {
  try {
    const found = await transaction.execute<{ record_type: string; records: number }>(statement);
    return found.rows.map((row) => ({ recordType: row.record_type, records: row.records }));
  } catch (error) {
    throw toRecordGrantError(error) ?? error;
  }
}

async function firstRow<Row extends Record<string, unknown>>(
  transaction: TenantTransaction,
  statement: ReturnType<typeof sql>,
): Promise<Row> {
  let row: Row | undefined;
  try {
    row = (await transaction.execute<Row>(statement)).rows[0] as Row | undefined;
  } catch (error) {
    throw toRecordGrantError(error) ?? error;
  }
  if (row === undefined) {
    throw new Error('A grant function returned no row.');
  }
  return row;
}
