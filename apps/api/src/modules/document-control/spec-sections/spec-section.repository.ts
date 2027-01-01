import { and, asc, eq, gt, ilike, inArray, or, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { literally } from '../submittals/work-package-rule.js';
import { sectionKey, sectionKeySql } from './section-key.js';
import { specSections } from './spec-section.schema.js';

export type StoredSection = typeof specSections.$inferSelect;
export type NewSection = typeof specSections.$inferInsert;
export type SectionChanges = {
  [Key in 'titleEn' | 'titleAr' | 'division' | 'status']?: NewSection[Key] | undefined;
};

/** Reads and writes of the index. Row security keeps each to the caller's tenant and project. */
export async function page(
  tx: TenantTransaction,
  projectId: string,
  filter: { after?: string | undefined; search?: string | undefined; limit: number },
): Promise<StoredSection[]> {
  const { after, search, limit } = filter;
  const pattern = search === undefined ? undefined : literally(search);
  return tx
    .select()
    .from(specSections)
    .where(
      and(
        eq(specSections.projectId, projectId),
        after === undefined ? undefined : gt(specSections.sectionNo, after),
        pattern === undefined
          ? undefined
          : or(
              ilike(specSections.sectionNo, pattern),
              ilike(specSections.titleEn, pattern),
              ilike(specSections.titleAr, pattern),
            ),
      ),
    )
    .orderBy(asc(specSections.sectionNo))
    .limit(limit);
}

export async function find(
  tx: TenantTransaction,
  projectId: string,
  id: string,
): Promise<StoredSection | undefined> {
  const [row] = await tx
    .select()
    .from(specSections)
    .where(and(eq(specSections.projectId, projectId), eq(specSections.id, id)))
    .for('update');
  return row;
}

export async function byNumbers(
  tx: TenantTransaction,
  projectId: string,
  numbers: readonly string[],
): Promise<StoredSection[]> {
  if (numbers.length === 0) return [];
  return tx
    .select()
    .from(specSections)
    .where(
      and(
        eq(specSections.projectId, projectId),
        inArray(sectionKeySql(specSections.sectionNo), numbers.map(sectionKey)),
      ),
    );
}

export async function insert(tx: TenantTransaction, rows: NewSection[]): Promise<StoredSection[]> {
  return rows.length === 0 ? [] : tx.insert(specSections).values(rows).returning();
}

export async function update(
  tx: TenantTransaction,
  id: string,
  userId: string,
  changes: SectionChanges,
): Promise<StoredSection> {
  const [row] = await tx
    .update(specSections)
    .set({ ...changes, updatedBy: userId, updatedAt: sql`now()` })
    .where(eq(specSections.id, id))
    .returning();
  if (row === undefined) throw new Error('A locked section was not there to update.');
  return row;
}
