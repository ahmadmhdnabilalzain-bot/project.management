import { and, eq } from 'drizzle-orm';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Outbox } from '../../platform/events/outbox.js';
import { requirementSeedKey, SEED_CATALOGUE, type SeedCatalogue } from './catalogue.js';
import {
  lockMatrixScopes,
  type MatrixChange,
  type MatrixScope,
  recordMatrixChanges,
  scopeOf,
} from './matrix-version.js';
import {
  restatesLaw,
  rowFor,
  type SeedRequirementRow,
  switchTypesOn,
  takeOverAsLaw,
} from './seed-law-rows.js';
import { documentRequirements, documentTypes, staffRoles } from './staff-documents.schema.js';

/** What one run did. All counts are zero when the tenant already had the catalogue. */
export interface SeedReport {
  readonly documentTypes: number;
  readonly staffRoles: number;
  readonly requirements: number;
  /** Seed keys of held rows the catalogue turned into law rows, or restated as law. */
  readonly lawRows: readonly string[];
  /** Seed keys of rows added inactive, because the tenant switched their type off. */
  readonly inactiveRequirements: readonly string[];
  /** Codes of types switched on again because a law requirement needs them. */
  readonly reactivatedTypes: readonly string[];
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
 * It adds: a row that exists (changed, re-scoped or deactivated by the tenant included) is left
 * as it is, so it is safe to run again. The one exception is a row the catalogue states as law,
 * which wins over what the tenant holds. A requirement row it adds is a matrix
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
  // Before any row is read or written: version locks come before the row locks of a matrix write.
  await lockMatrixScopes(transaction, tenantId, rows.map(scopeFor));
  const applied = await applyRequirements(transaction, tenantId, rows, scopeFor);

  return {
    documentTypes: addedTypes.length,
    staffRoles: addedRoles.length,
    requirements: applied.added,
    lawRows: applied.lawRows,
    inactiveRequirements: applied.inactiveRequirements,
    reactivatedTypes: applied.reactivatedTypes,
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

/**
 * Adds the rows the tenant does not hold. A row the tenant has is left as it is, except where the
 * catalogue now states a law (`seed-law-rows.ts`). A row for a type the tenant switched off is
 * added inactive, unless it states a law, which switches the type on again.
 */
async function applyRequirements(
  transaction: TenantTransaction,
  tenantId: string,
  rows: readonly SeedRequirementRow[],
  scopeFor: (row: SeedRequirementRow) => MatrixScope,
) {
  const audit = new AuditWriter();
  const held = await transaction
    .select()
    .from(documentRequirements)
    .where(eq(documentRequirements.tenantId, tenantId))
    .for('update');
  const off = new Set(
    (
      await transaction
        .select({ id: documentTypes.id })
        .from(documentTypes)
        .where(and(eq(documentTypes.tenantId, tenantId), eq(documentTypes.active, false)))
    ).map((type) => type.id),
  );
  const changes: MatrixChange[] = [];
  const lawRows: string[] = [];
  const lawTypes = new Set<string>();
  const toInsert: (SeedRequirementRow & { readonly active: boolean })[] = [];
  for (const row of rows) {
    const law = row.basis === 'law';
    const target = law ? rowFor(held, row) : undefined;
    if (law) lawTypes.add(row.documentTypeId);
    if (target !== undefined) {
      if (target.basis === 'law' && !restatesLaw(target, row)) continue;
      changes.push(await takeOverAsLaw(transaction, audit, held, target, row, scopeFor(row)));
      lawRows.push(row.seedKey);
    } else {
      toInsert.push({ ...row, active: law || !off.has(row.documentTypeId) });
    }
  }
  const reactivatedTypes = await switchTypesOn(transaction, audit, [...lawTypes]);
  const added =
    toInsert.length === 0
      ? []
      : await transaction
          .insert(documentRequirements)
          .values(toInsert)
          .onConflictDoNothing()
          .returning();
  const wanted = new Map(toInsert.map((row) => [row.seedKey, row]));
  for (const row of added.filter((candidate) => candidate.active)) {
    const source = wanted.get(row.seedKey ?? '');
    if (source === undefined) throw new Error(`An unwanted requirement was added: ${row.id}`);
    changes.push({
      requirementId: row.id,
      rowVersion: row.rowVersion,
      staffRoleId: row.staffRoleId,
      documentTypeId: row.documentTypeId,
      changeKind: 'added',
      scope: scopeFor(source),
    });
  }
  await recordMatrixChanges(transaction, new Outbox(), tenantId, { type: 'system' }, changes);
  return {
    added: added.length,
    lawRows,
    inactiveRequirements: added.filter((row) => !row.active).map((row) => row.seedKey ?? row.id),
    reactivatedTypes,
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
