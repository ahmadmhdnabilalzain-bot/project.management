import { PARTY_TYPE_CATALOGUE, type SubmittalKind } from '@pm/contracts';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { organisations, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { requirementSystems } from '../requirements/requirement.schema.js';
import { submittalRevisions, submittals } from '../submittals/submittal.schema.js';
import { submissionPlanItems as items } from './submission-plan.schema.js';

export type PlanItemRow = typeof items.$inferSelect;
export type PlanItemValues = Omit<
  typeof items.$inferInsert,
  'id' | 'rowVersion' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy' | 'status'
>;

export interface ReadPlanItem {
  readonly item: PlanItemRow;
  readonly systemCode: string | null;
  readonly responsibleName: string;
  readonly subcontractorName: string | null;
  readonly submitted: boolean;
  readonly unseen: boolean;
}

const SUBCONTRACTOR_TYPES = Object.entries(PARTY_TYPE_CATALOGUE)
  .filter(
    ([, { class: partyClass }]) => partyClass === 'subcontractor' || partyClass === 'supplier',
  )
  .map(([type]) => type);

const responsible = alias(organisations, 'plan_responsible');
const subcontractor = alias(organisations, 'plan_subcontractor');

/**
 * A revision of the linked submittal has reached the reviewer, which is when its review due date is
 * set. That is also when the consultants and the client are given the submittal to read.
 */
const submitted = sql<boolean>`exists (select 1 from ${submittalRevisions} r
  where r.tenant_id = ${items.tenantId} and r.submittal_id = ${items.submittalId}
    and r.review_due_on is not null and r.state <> 'withdrawn')`;

/** Row security decides what the reader sees of the linked submittal. */
const unseen = sql<boolean>`${items.submittalId} is not null and not exists (select 1
  from ${submittals} s where s.tenant_id = ${items.tenantId} and s.id = ${items.submittalId})`;

/** In the order they are due to be submitted. `ownedBy` leaves out every other company's rows. */
export const readItems = (
  tx: TenantTransaction,
  projectId: string,
  { ownedBy, itemId }: { readonly ownedBy?: string | undefined; readonly itemId?: string },
): Promise<ReadPlanItem[]> =>
  tx
    .select({
      item: items,
      systemCode: requirementSystems.systemCode,
      responsibleName: responsible.legalNameEn,
      subcontractorName: subcontractor.legalNameEn,
      submitted,
      unseen,
    })
    .from(items)
    .leftJoin(requirementSystems, eq(requirementSystems.id, items.systemId))
    .innerJoin(responsible, eq(responsible.id, items.responsibleOrgId))
    .leftJoin(subcontractor, eq(subcontractor.id, items.subcontractorOrgId))
    .where(
      and(
        eq(items.projectId, projectId),
        ownedBy === undefined ? undefined : eq(items.responsibleOrgId, ownedBy),
        itemId === undefined ? undefined : eq(items.id, itemId),
      ),
    )
    .orderBy(asc(items.plannedSubmitDate), asc(items.titleEn), asc(items.id));

/**
 * Held against another change until the transaction ends. The update policy of the table lets a
 * company lock its own rows only, so another company's row is not found here.
 */
export async function lockItem(
  tx: TenantTransaction,
  projectId: string,
  itemId: string,
): Promise<PlanItemRow | undefined> {
  const [row] = await tx
    .select()
    .from(items)
    .where(and(eq(items.projectId, projectId), eq(items.id, itemId)))
    .for('update');
  return row;
}

/** Undefined when a submission of this kind and title is planned already. */
export async function insertItem(
  tx: TenantTransaction,
  values: PlanItemValues,
  userId: string,
): Promise<PlanItemRow | undefined> {
  const [row] = await tx
    .insert(items)
    .values({ ...values, createdBy: userId, updatedBy: userId })
    .onConflictDoNothing()
    .returning();
  return row;
}

export async function updateItem(
  tx: TenantTransaction,
  item: PlanItemRow,
  change: Partial<PlanItemValues> & { readonly status?: PlanItemRow['status'] },
  userId: string,
): Promise<void> {
  await tx
    .update(items)
    .set({ ...change, rowVersion: item.rowVersion + 1, updatedBy: userId, updatedAt: sql`now()` })
    .where(eq(items.id, item.id));
}

/** The issued systems of the project by their code. */
export async function systemIds(
  tx: TenantTransaction,
  projectId: string,
): Promise<ReadonlyMap<string, string>> {
  const rows = await tx
    .select({ id: requirementSystems.id, code: requirementSystems.systemCode })
    .from(requirementSystems)
    .where(eq(requirementSystems.projectId, projectId));
  return new Map(rows.map(({ code, id }) => [code, id]));
}

/** The subcontractors and suppliers on the project, by name. */
export function subcontractors(
  tx: TenantTransaction,
  projectId: string,
): Promise<{ organisationId: string; name: string }[]> {
  return tx
    .selectDistinct({ organisationId: organisations.id, name: organisations.legalNameEn })
    .from(participants)
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.partyType, SUBCONTRACTOR_TYPES),
        ne(participants.status, 'removed'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(asc(organisations.legalNameEn));
}

export async function isOwnSubmittal(
  tx: TenantTransaction,
  of: {
    readonly projectId: string;
    readonly ownerOrgId: string;
    readonly submittalId: string;
    readonly kind: SubmittalKind;
  },
): Promise<boolean> {
  const rows = await tx
    .select({ id: submittals.id })
    .from(submittals)
    .where(
      and(
        eq(submittals.projectId, of.projectId),
        eq(submittals.ownerOrgId, of.ownerOrgId),
        eq(submittals.id, of.submittalId),
        eq(submittals.kind, of.kind),
        isNull(submittals.deletedAt),
      ),
    );
  return rows.length > 0;
}
