import { complianceRequirementChangedV1, type RequirementChangeKind } from '@pm/contracts';
import { asc, inArray, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EventActor, Outbox } from '../../platform/events/outbox.js';
import { complianceSettings, staffRoles } from './staff-documents.schema.js';

/**
 * Versions of the required-documents matrix (design section 4.6). A write that changes what a
 * person or a company must hold stamps the version of the row's scope and emits EV-S7, in the
 * transaction that changes the row. Status reads compare against these versions.
 */

export type MatrixScope =
  | { readonly kind: 'baseline' }
  | { readonly kind: 'company' }
  | { readonly kind: 'role'; readonly staffRoleId: string };

/** A row without a role is the baseline, unless its type is a company document. */
export const scopeOf = (staffRoleId: string | null, subjectKind: string): MatrixScope => {
  if (staffRoleId !== null) return { kind: 'role', staffRoleId };
  return subjectKind === 'company' ? { kind: 'company' } : { kind: 'baseline' };
};

const LOCK_NAMESPACE = 'pm.compliance.version:';
const keyOf = (scope: MatrixScope): string =>
  scope.kind === 'role' ? `role:${scope.staffRoleId}` : scope.kind;

/** Baseline, then company, then roles in ascending id: one total order, so no cycle of waits. */
const rank = (key: string): string => (key === 'baseline' ? '0' : key === 'company' ? '1' : key);

/** Exclusive version locks, held to commit. Take them BEFORE any row lock of the write. */
export async function lockMatrixScopes(
  transaction: TenantTransaction,
  tenantId: string,
  scopes: readonly MatrixScope[],
): Promise<void> {
  const keys = [...new Set(scopes.map(keyOf))].sort((a, b) => rank(a).localeCompare(rank(b)));
  for (const key of keys) {
    const lock = `${LOCK_NAMESPACE}${tenantId}:${key}`;
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
  }
}

export interface MatrixChange {
  readonly requirementId: string;
  readonly rowVersion: number;
  readonly staffRoleId: string | null;
  readonly documentTypeId: string;
  readonly changeKind: RequirementChangeKind;
  readonly scope: MatrixScope;
}

/** `clock_timestamp()`, not `now()`: read after the lock, never the start of the transaction. */
const lockedNow = sql`clock_timestamp()`;

async function stampScopes(
  transaction: TenantTransaction,
  tenantId: string,
  scopes: readonly MatrixScope[],
): Promise<void> {
  const columns = {
    ...(scopes.some((scope) => scope.kind === 'baseline')
      ? { requirementsChangedAt: lockedNow }
      : {}),
    ...(scopes.some((scope) => scope.kind === 'company')
      ? { companyRequirementsChangedAt: lockedNow }
      : {}),
  };
  if (Object.keys(columns).length > 0) {
    await transaction
      .insert(complianceSettings)
      .values({ tenantId, ...columns })
      .onConflictDoUpdate({ target: complianceSettings.tenantId, set: columns });
  }
  const roleIds = scopes.flatMap((scope) => (scope.kind === 'role' ? [scope.staffRoleId] : []));
  if (roleIds.length > 0) {
    // Row locks in id order first, so two writers of several roles cannot deadlock.
    await transaction
      .select({ id: staffRoles.id })
      .from(staffRoles)
      .where(inArray(staffRoles.id, roleIds))
      .orderBy(asc(staffRoles.id))
      .for('no key update');
    await transaction
      .update(staffRoles)
      .set({ requirementsChangedAt: lockedNow })
      .where(inArray(staffRoles.id, roleIds));
  }
}

/** Stamps every changed scope and emits one EV-S7 per changed row. Call after the row writes. */
export async function recordMatrixChanges(
  transaction: TenantTransaction,
  outbox: Outbox,
  tenantId: string,
  actor: EventActor,
  changes: readonly MatrixChange[],
): Promise<void> {
  if (changes.length === 0) return;
  await stampScopes(
    transaction,
    tenantId,
    changes.map((change) => change.scope),
  );
  for (const change of changes) {
    await outbox.emit(transaction, complianceRequirementChangedV1, {
      aggregateId: change.requirementId,
      aggregateVersion: change.rowVersion,
      actor,
      payload: {
        requirement_id: change.requirementId,
        staff_role_id: change.staffRoleId,
        document_type_id: change.documentTypeId,
        change_kind: change.changeKind,
      },
    });
  }
}
