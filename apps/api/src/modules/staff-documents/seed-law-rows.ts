import { and, eq, inArray } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MatrixChange, MatrixScope } from './matrix-version.js';
import { documentTypeResponse, requirementResponse, type RequirementRow } from './responses.js';
import { documentRequirements, documentTypes } from './staff-documents.schema.js';
import { SEVERITIES } from './vocabulary.js';

/**
 * What a later catalogue version does when it states a law over what a tenant already has, a law
 * row included,
 * (RULINGS: a law row wins). The row the tenant holds for the same role, type, emirate and regime
 * becomes the law row, never weaker than the severity the tenant gave it, and a type the tenant
 * switched off is switched on. Both are audited; nothing here runs on the runtime role.
 */

/** A catalogue row with the tenant's ids filled in. */
export interface SeedRequirementRow {
  readonly tenantId: string;
  readonly origin: string;
  readonly catalogueVersion: number;
  readonly seedKey: string;
  readonly staffRoleId: string | null;
  readonly documentTypeId: string;
  readonly severity: (typeof SEVERITIES)[number];
  readonly basis: string;
  readonly emirateProfile: string;
  readonly appliesToRegime: string;
  readonly sourceRef: string | null;
}

const sameKey = (row: RequirementRow, wanted: SeedRequirementRow): boolean =>
  row.active &&
  row.staffRoleId === wanted.staffRoleId &&
  row.documentTypeId === wanted.documentTypeId &&
  row.emirateProfile === wanted.emirateProfile &&
  row.appliesToRegime === wanted.appliesToRegime;

/** The row that has to become the law row: the active one at its key, else the one seeded as it. */
export const rowFor = (
  held: readonly RequirementRow[],
  wanted: SeedRequirementRow,
): RequirementRow | undefined =>
  held.find((row) => sameKey(row, wanted)) ?? held.find((row) => row.seedKey === wanted.seedKey);

/** `SEVERITIES` is listed strictest first. */
const strictest = (first: string, second: string): string =>
  SEVERITIES.find((severity) => severity === first || severity === second) ?? second;

/**
 * Whether a later catalogue states a law row the tenant already holds differently: stricter, or
 * from another source. A newer version that repeats it, or an older catalogue, changes nothing.
 */
export const restatesLaw = (target: RequirementRow, wanted: SeedRequirementRow): boolean =>
  wanted.catalogueVersion > target.catalogueVersion &&
  (strictest(target.severity, wanted.severity) !== target.severity ||
    target.sourceRef !== wanted.sourceRef);

/** The seed key is unique per tenant; a tenant row that takes over may find it already used. */
const seedKeyFor = (
  held: readonly RequirementRow[],
  target: RequirementRow,
  wanted: SeedRequirementRow,
): string => {
  if (target.seedKey !== null) return target.seedKey;
  const used = held.some((row) => row.seedKey === wanted.seedKey);
  return used ? `${wanted.seedKey}#v${String(wanted.catalogueVersion)}` : wanted.seedKey;
};

export async function takeOverAsLaw(
  transaction: TenantTransaction,
  audit: AuditWriter,
  held: readonly RequirementRow[],
  target: RequirementRow,
  wanted: SeedRequirementRow,
  scope: MatrixScope,
): Promise<MatrixChange> {
  const [after] = await transaction
    .update(documentRequirements)
    .set({
      origin: wanted.origin,
      seedKey: seedKeyFor(held, target, wanted),
      catalogueVersion: wanted.catalogueVersion,
      basis: wanted.basis,
      sourceRef: wanted.sourceRef,
      severity: strictest(target.severity, wanted.severity),
      emirateProfile: wanted.emirateProfile,
      appliesToRegime: wanted.appliesToRegime,
      active: true,
      updatedAt: new Date(),
      updatedBy: null,
    })
    .where(eq(documentRequirements.id, target.id))
    .returning();
  if (after === undefined) throw new Error(`The requirement ${target.id} vanished under its lock.`);
  const rescoped =
    target.emirateProfile !== after.emirateProfile ||
    target.appliesToRegime !== after.appliesToRegime;
  const changeKind = !target.active ? 'added' : rescoped ? 'scope_changed' : 'severity_changed';
  // The event has no kind for a new source; the audit entry says it was one.
  const onlySource = target.basis === 'law' && target.severity === after.severity;
  await audit.record(transaction, {
    actorType: 'system',
    action: `compliance.requirement_changed.${onlySource ? 'annotated' : changeKind}`,
    recordType: 'document_requirement',
    recordId: after.id,
    before: requirementResponse(target),
    after: requirementResponse(after),
  });
  return {
    requirementId: after.id,
    rowVersion: after.rowVersion,
    staffRoleId: after.staffRoleId,
    documentTypeId: after.documentTypeId,
    changeKind,
    scope,
  };
}

/** Switches the given types on where they are off, and returns their codes. */
export async function switchTypesOn(
  transaction: TenantTransaction,
  audit: AuditWriter,
  documentTypeIds: readonly string[],
): Promise<string[]> {
  if (documentTypeIds.length === 0) return [];
  const off = await transaction
    .select()
    .from(documentTypes)
    .where(and(inArray(documentTypes.id, [...documentTypeIds]), eq(documentTypes.active, false)))
    .for('update');
  for (const before of off) {
    const [after] = await transaction
      .update(documentTypes)
      .set({ active: true, updatedAt: new Date(), updatedBy: null })
      .where(eq(documentTypes.id, before.id))
      .returning();
    if (after === undefined) throw new Error(`The type ${before.id} vanished under its lock.`);
    await audit.record(transaction, {
      actorType: 'system',
      action: 'compliance.document_type_changed',
      recordType: 'document_type',
      recordId: after.id,
      before: documentTypeResponse(before),
      after: documentTypeResponse(after),
    });
  }
  return off.map((type) => type.code);
}
