import { eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Outbox } from '../../platform/events/outbox.js';
import { requirementSeedKey, SEED_CATALOGUE, type SeedCatalogue } from './catalogue.js';
import { lockMatrixScopes, recordMatrixChanges, scopeOf } from './matrix-version.js';
import { documentRequirements, documentTypes, staffRoles } from './staff-documents.schema.js';

/** What one run did. All counts are zero when the tenant already had the catalogue. */
export interface SeedReport {
  readonly documentTypes: number;
  readonly staffRoles: number;
  readonly requirements: number;
  /**
   * Codes the catalogue uses that the tenant already holds as its OWN row. That row is left
   * alone and no system requirement is attached to it; someone has to rename it and seed again.
   */
  readonly conflicts: {
    readonly documentTypes: readonly string[];
    readonly staffRoles: readonly string[];
  };
}

const SYSTEM = 'system';

/**
 * Gives a tenant the system catalogue: document types, staff roles and the required-documents
 * matrix. Call it inside the tenant's transaction (`withTenant`) when the installation or tenant
 * is set up, on a PROVISIONING connection: the runtime role `pm_app` may not write system rows.
 *
 * It only ever adds: a row that exists (changed, re-scoped or deactivated by the tenant included)
 * is left exactly as it is, so it is safe to run again. A requirement row it adds is a matrix
 * write (design section 4.6): in the same transaction the scope gets a new version and EV-S7 is
 * emitted, so a later catalogue version re-evaluates the people it touches.
 */
export async function seedStaffDocumentCatalogue(
  transaction: TenantTransaction,
  tenantId: string,
  catalogue: SeedCatalogue = SEED_CATALOGUE,
): Promise<SeedReport> {
  const common = { tenantId, origin: SYSTEM, catalogueVersion: catalogue.catalogueVersion };
  const addedTypes = await transaction
    .insert(documentTypes)
    .values(
      catalogue.documentTypes.map((type) => ({
        ...common,
        ...type,
        defaultAlertOffsetsDays: [...type.defaultAlertOffsetsDays],
        alertAudience: [...type.alertAudience],
      })),
    )
    .onConflictDoNothing()
    .returning({ id: documentTypes.id });
  const addedRoles = await transaction
    .insert(staffRoles)
    .values(
      catalogue.staffRoles.map(({ position: _position, ...role }) => ({
        ...common,
        ...role,
        partyTypes: [...role.partyTypes],
      })),
    )
    .onConflictDoNothing()
    .returning({ id: staffRoles.id });

  const types = await rowsByOrigin(transaction, documentTypes, tenantId);
  const roles = await rowsByOrigin(transaction, staffRoles, tenantId);
  const rows = catalogue.requirements.flatMap((row) => {
    const { role, type, ...attributes } = row;
    const documentTypeId = types.systemIds.get(type);
    const staffRoleId = role === null ? null : roles.systemIds.get(role);
    // A code the tenant holds as its own row has no system id: nothing is attached to it.
    if (documentTypeId === undefined || staffRoleId === undefined) return [];
    return [
      { ...common, ...attributes, staffRoleId, documentTypeId, seedKey: requirementSeedKey(row) },
    ];
  });
  const subjects = new Map(catalogue.documentTypes.map((type) => [type.code, type.subjectKind]));
  const subjectById = new Map(
    [...types.systemIds].map(([code, id]) => [id, subjects.get(code) ?? 'person']),
  );
  const scopeFor = (row: { staffRoleId: string | null; documentTypeId: string }) =>
    scopeOf(row.staffRoleId, subjectById.get(row.documentTypeId) ?? 'person');
  // Before the insert: the version locks always come before the row locks of a matrix write.
  await lockMatrixScopes(transaction, tenantId, rows.map(scopeFor));
  const addedRequirements = await transaction
    .insert(documentRequirements)
    .values(rows)
    .onConflictDoNothing()
    .returning();
  await recordMatrixChanges(
    transaction,
    new Outbox(),
    tenantId,
    { type: 'system' },
    addedRequirements.map((row) => ({
      requirementId: row.id,
      rowVersion: row.rowVersion,
      staffRoleId: row.staffRoleId,
      documentTypeId: row.documentTypeId,
      changeKind: 'added' as const,
      scope: scopeFor(row),
    })),
  );

  return {
    documentTypes: addedTypes.length,
    staffRoles: addedRoles.length,
    requirements: addedRequirements.length,
    conflicts: {
      documentTypes: catalogue.documentTypes
        .map((type) => type.code)
        .filter((code) => types.tenantCodes.has(code)),
      staffRoles: catalogue.staffRoles
        .map((role) => role.code)
        .filter((code) => roles.tenantCodes.has(code)),
    },
  };
}

/** The tenant filter is explicit: a provisioning login may not be bound by row level security. */
async function rowsByOrigin(
  transaction: TenantTransaction,
  table: typeof documentTypes | typeof staffRoles,
  tenantId: string,
) {
  const rows = await transaction
    .select({ code: table.code, id: table.id, origin: table.origin })
    .from(table)
    .where(eq(table.tenantId, tenantId));
  const system = rows.filter((row) => row.origin === SYSTEM);
  return {
    systemIds: new Map(system.map((row) => [row.code, row.id])),
    tenantCodes: new Set(rows.filter((row) => row.origin !== SYSTEM).map((row) => row.code)),
  };
}
