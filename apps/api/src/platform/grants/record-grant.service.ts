import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AuditWriter } from '../audit/audit-writer.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { GRANT_ROLES, GRT_RECORD_TYPE_PATTERN, type GrantRole } from './grant-roles.js';
import {
  RECORD_GRANT_REASONS,
  RecordGrantError,
  toRecordGrantError,
} from './record-grant.errors.js';

/** Audit action codes of the two grant operations. */
export const GRANT_AUDIT_ACTIONS = {
  grant: 'record_grant.add',
  revoke: 'record_grant.revoke',
} as const;

const grantInputSchema = z.object({
  recordType: z.string().regex(GRT_RECORD_TYPE_PATTERN),
  recordId: z.uuid(),
  orgId: z.uuid(),
  grantRole: z.enum(GRANT_ROLES),
});
const revokeInputSchema = grantInputSchema.omit({ grantRole: true });

export type GrantRecordAccessInput = z.input<typeof grantInputSchema>;
export type RevokeRecordAccessInput = z.input<typeof revokeInputSchema>;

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
    actor: GrantActor,
    input: GrantRecordAccessInput,
  ): Promise<GrantResult> {
    const parsed = parse(grantInputSchema, input);
    const changed = await call(
      transaction,
      sql`select pm_grants.grant_record_access(${parsed.recordType}::text, ${parsed.recordId}::uuid, ${parsed.orgId}::uuid, ${parsed.grantRole}::text) as changed`,
    );
    await this.audit.record(transaction, {
      actorType: 'user',
      actorId: actor.userId,
      action: GRANT_AUDIT_ACTIONS.grant,
      recordType: parsed.recordType,
      recordId: parsed.recordId,
      after: { orgId: parsed.orgId, grantRole: parsed.grantRole, changed },
    });
    return { ...parsed, changed };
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
  try {
    const result = await transaction.execute<{ changed: boolean }>(statement);
    return result.rows[0]?.changed === true;
  } catch (error) {
    throw toRecordGrantError(error) ?? error;
  }
}
