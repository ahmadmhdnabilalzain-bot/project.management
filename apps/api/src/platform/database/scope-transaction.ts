import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { runWithTenantContext } from '../context/request-context.js';
import {
  type AppDatabase,
  InvalidTenantIdError,
  type TenantTransaction,
} from './tenant-transaction.js';

const uuidSchema = z.uuid();

/** Longest accepted principal key, and most keys one request may carry. Both bound the setting's size. */
const MAX_PRINCIPAL_KEY_LENGTH = 128;
const MAX_PRINCIPAL_KEYS = 64;
const principalKeySchema = z
  .string()
  .min(1)
  .max(MAX_PRINCIPAL_KEY_LENGTH)
  .regex(/^[A-Za-z0-9_.:-]+$/);

/** The closed set of settings `withScope` binds. */
type SettingName =
  | 'app.tenant_id'
  | 'app.project_id'
  | 'app.user_id'
  | 'app.party_org_id'
  | 'app.participant_id'
  | 'app.principal_keys';

/** A scope field that is not what the server's own resolver would produce is a programming error. */
export class InvalidScopeError extends Error {
  constructor(
    readonly field: keyof RequestScope | keyof BidderScope,
    options?: { readonly cause?: unknown },
  ) {
    super(`A request scope requires a valid ${field}.`, options);
    this.name = 'InvalidScopeError';
  }
}

/**
 * The request settings ADR-0005 Amendments 2 and 4 name, resolved by the server (the API core
 * request context) from the session and memberships. A header or body value is never a source.
 */
export interface RequestScope {
  readonly tenantId: string;
  /** The project the request acts on: required for every table of class WSH, GRT, PRV and CON. */
  readonly projectId?: string;
  /** The organisation the caller acts for on this project (class PRV, GRT grants). */
  readonly partyOrgId?: string;
  /** The participant the caller acts as on this project (class CON, through `contract_party`). */
  readonly participantId?: string;
  /** The signed-in user (class MBR: a conversation's rows are readable by its members only). */
  readonly userId?: string;
  /**
   * Opaque keys naming the caller (for example `user:<id>`, `role:<participant id>:<role key>`), for policies that match
   * a grant to the caller. Bound sorted and de-duplicated, so the value is stable per caller.
   */
  readonly principalKeys?: readonly string[];
}

export interface WithScopeOptions {
  /** Server-side bound for every statement in the transaction, in whole milliseconds. */
  readonly statementTimeoutMs: number;
}

function parseUuid(
  field: 'projectId' | 'partyOrgId' | 'participantId' | 'userId',
  value: string,
): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new InvalidScopeError(field, { cause: parsed.error });
  }
  return parsed.data;
}

function parsePrincipalKeys(keys: readonly string[]): string {
  if (keys.length > MAX_PRINCIPAL_KEYS) {
    throw new InvalidScopeError('principalKeys');
  }
  const parsed = z.array(principalKeySchema).safeParse(keys);
  if (!parsed.success) {
    throw new InvalidScopeError('principalKeys', { cause: parsed.error });
  }
  return [...new Set(parsed.data)].sort().join(',');
}

/** An invited company reading one tender (design `tender.md` 4.2). Every field is required. */
export interface BidderScope {
  readonly tenantId: string;
  readonly projectId: string;
  readonly tenderId: string;
  /** The organisation of the signed-in person, taken from the session. */
  readonly partyOrgId: string;
}

/**
 * Runs `fn` as `pm_bidder`: the transaction switches role, so the only rows and columns it reaches
 * are the ones granted to a bidder, whatever the query says. Role and settings end with the
 * transaction, so a pooled connection never carries either into the next request.
 */
export async function withBidderScope<T>(
  database: AppDatabase,
  scope: BidderScope,
  fn: (transaction: TenantTransaction) => Promise<T>,
  options: WithScopeOptions,
): Promise<T> {
  const tenderId = uuidSchema.safeParse(scope.tenderId);
  if (!tenderId.success) {
    throw new InvalidScopeError('tenderId', { cause: tenderId.error });
  }
  return withScope(
    database,
    { tenantId: scope.tenantId, projectId: scope.projectId, partyOrgId: scope.partyOrgId },
    async (transaction) => {
      await transaction.execute(sql`select set_config('app.tender_id', ${tenderId.data}, true)`);
      await transaction.execute(sql`set local role pm_bidder`);
      return fn(transaction);
    },
    options,
  );
}

/**
 * Runs `fn` in a transaction that carries the whole request scope, setting every `app.*` setting
 * once with `set_config(..., is_local => true)`: transaction-local, so a pooled connection never
 * carries one request's scope into the next. A setting the scope does not provide is left unset,
 * which every policy helper reads as NULL, so a policy that needs it matches no row (fail closed).
 *
 * Modules never set these settings themselves (leader ruling, section 2): the request context
 * calls this. `withTenant` stays for tenant-level work that needs no project.
 */
export async function withScope<T>(
  database: AppDatabase,
  scope: RequestScope,
  fn: (transaction: TenantTransaction) => Promise<T>,
  options: WithScopeOptions,
): Promise<T> {
  const tenantId = uuidSchema.safeParse(scope.tenantId);
  if (!tenantId.success) {
    throw new InvalidTenantIdError({ cause: tenantId.error });
  }
  const timeoutMs = options.statementTimeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('withScope requires a positive whole-millisecond statement timeout.');
  }
  const settings: [name: SettingName, value: string][] = [['app.tenant_id', tenantId.data]];
  if (scope.projectId !== undefined) {
    settings.push(['app.project_id', parseUuid('projectId', scope.projectId)]);
  }
  if (scope.partyOrgId !== undefined) {
    settings.push(['app.party_org_id', parseUuid('partyOrgId', scope.partyOrgId)]);
  }
  if (scope.participantId !== undefined) {
    settings.push(['app.participant_id', parseUuid('participantId', scope.participantId)]);
  }
  if (scope.userId !== undefined) {
    settings.push(['app.user_id', parseUuid('userId', scope.userId)]);
  }
  if (scope.principalKeys !== undefined) {
    settings.push(['app.principal_keys', parsePrincipalKeys(scope.principalKeys)]);
  }
  return database.transaction(async (transaction) => {
    for (const [name, value] of settings) {
      // `name` is one of the closed set of constants above, never input, so it is safe as SQL text.
      await transaction.execute(sql`select set_config(${sql.raw(`'${name}'`)}, ${value}, true)`);
    }
    await transaction.execute(
      sql`select set_config('statement_timeout', ${String(timeoutMs)}, true)`,
    );
    return runWithTenantContext(tenantId.data, () => fn(transaction));
  });
}

/**
 * Inside `withBidderScope`: back to the application's own role, for what the platform writes about
 * a bidder's action (the audit chain). `pm_bidder` is granted none of it. Call it last: what
 * follows reads and writes as `pm_app`, with no bidder wall.
 */
export async function leaveBidderRole(transaction: TenantTransaction): Promise<void> {
  await transaction.execute(sql`reset role`);
}
