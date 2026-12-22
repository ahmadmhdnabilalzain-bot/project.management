import { eq } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { requirementSeedKey, SEED_CATALOGUE, type SeedCatalogue } from './catalogue.js';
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
 * is left exactly as it is, so it is safe to run again. It is the FIRST fill. Adding requirement
 * rows to a tenant that already has people is a matrix write (design section 4.6: new version and
 * event), which the re-evaluation slice adds before any later catalogue version ships.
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
  const addedRequirements = await transaction
    .insert(documentRequirements)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: documentRequirements.id });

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
