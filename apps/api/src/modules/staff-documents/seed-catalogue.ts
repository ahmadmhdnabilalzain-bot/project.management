import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { requirementSeedKey, SEED_CATALOGUE, type SeedCatalogue } from './catalogue.js';
import { documentRequirements, documentTypes, staffRoles } from './staff-documents.schema.js';

/** How many rows of each table this run added. All zero when the tenant already had them. */
export interface SeededRows {
  readonly documentTypes: number;
  readonly staffRoles: number;
  readonly requirements: number;
}

const SYSTEM = 'system';

function idOf(ids: ReadonlyMap<string, string>, code: string): string {
  const id = ids.get(code);
  if (id === undefined) {
    throw new Error(`Seed catalogue: no row for code ${code} in this tenant`);
  }
  return id;
}

/**
 * Gives a tenant the system catalogue: document types, staff roles and the required-documents
 * matrix. Call it inside the tenant's transaction (`withTenant`), when the tenant is created.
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
): Promise<SeededRows> {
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

  const typeIds = await codeIds(transaction, documentTypes);
  const roleIds = await codeIds(transaction, staffRoles);
  const addedRequirements = await transaction
    .insert(documentRequirements)
    .values(
      catalogue.requirements.map((row) => {
        const { role, type, ...attributes } = row;
        return {
          ...common,
          ...attributes,
          staffRoleId: role === null ? null : idOf(roleIds, role),
          documentTypeId: idOf(typeIds, type),
          seedKey: requirementSeedKey(row),
        };
      }),
    )
    .onConflictDoNothing()
    .returning({ id: documentRequirements.id });

  return {
    documentTypes: addedTypes.length,
    staffRoles: addedRoles.length,
    requirements: addedRequirements.length,
  };
}

/** Row level security limits the read to the bound tenant. */
async function codeIds(
  transaction: TenantTransaction,
  table: typeof documentTypes | typeof staffRoles,
): Promise<ReadonlyMap<string, string>> {
  const rows = await transaction.select({ code: table.code, id: table.id }).from(table);
  return new Map(rows.map((row) => [row.code, row.id]));
}
