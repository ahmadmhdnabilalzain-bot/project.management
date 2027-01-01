import type { BaselineSetItem, BaselineSet, CreateBaselineSet } from '@pm/contracts';
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { drawingRevisions, drawings } from '../register/drawings.schema.js';
import { baselineSetItems as items, baselineSets as sets } from './baseline.schema.js';

export type SetRow = typeof sets.$inferSelect;

export interface Scope {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
}

export function toBaselineSet(row: SetRow): BaselineSet {
  const { authorityKey, approvalReference, stampDate } = row;
  return {
    id: row.id,
    kind: row.kind,
    disciplineCode: row.disciplineCode,
    name: row.name,
    status: row.status,
    frozenAt: row.frozenAt?.toISOString() ?? null,
    supersedesSetId: row.supersedesSetId,
    supersededAt: row.supersededAt?.toISOString() ?? null,
    authority:
      authorityKey === null || approvalReference === null || stampDate === null
        ? null
        : { authorityKey, approvalReference, stampDate },
    rowVersion: row.rowVersion,
  };
}

export const listSets = (tx: TenantTransaction, projectId: string): Promise<SetRow[]> =>
  tx
    .select()
    .from(sets)
    .where(eq(sets.projectId, projectId))
    .orderBy(asc(sets.disciplineCode), asc(sets.kind), asc(sets.createdAt), asc(sets.id));

/** With `lock`, held against another change until the transaction ends. */
export async function findSet(
  tx: TenantTransaction,
  projectId: string,
  setId: string,
  lock = false,
): Promise<SetRow | null> {
  const query = tx
    .select()
    .from(sets)
    .where(and(eq(sets.projectId, projectId), eq(sets.id, setId)));
  const [row] = await (lock ? query.for('update') : query);
  return row ?? null;
}

export const itemsOf = (tx: TenantTransaction, setId: string): Promise<BaselineSetItem[]> =>
  tx
    .select({
      id: items.id,
      drawingRevisionId: items.drawingRevisionId,
      drawingRef: drawings.ref,
      revisionCode: items.revisionCode,
      sheetRef: items.sheetRef,
    })
    .from(items)
    .innerJoin(drawings, eq(drawings.id, items.drawingId))
    .where(eq(items.setId, setId))
    .orderBy(asc(drawings.ref), asc(items.id));

/** Null when this set name is taken for the kind and discipline. */
export async function insertSet(
  tx: TenantTransaction,
  scope: Scope,
  set: CreateBaselineSet,
): Promise<SetRow | null> {
  const [row] = await tx
    .insert(sets)
    .values({
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      kind: set.kind,
      disciplineCode: set.disciplineCode,
      name: set.name,
      supersedesSetId: set.supersedesSetId ?? null,
      ...set.authority,
      createdBy: scope.userId,
      updatedBy: scope.userId,
    })
    .onConflictDoNothing({
      target: [sets.tenantId, sets.projectId, sets.kind, sets.disciplineCode, sets.name],
    })
    .returning();
  return row ?? null;
}

/**
 * The revision as the caller may read it, if it has been sent out with a file. Row security answers
 * for who may: a revision the caller's company holds no grant on is not found.
 */
export async function sentRevision(
  tx: TenantTransaction,
  { projectId, disciplineCode }: Pick<SetRow, 'projectId' | 'disciplineCode'>,
  revisionId: string,
) {
  const [row] = await tx
    .select({
      drawingId: drawingRevisions.drawingId,
      revisionCode: drawingRevisions.code,
      sheetRef: drawingRevisions.sheetNumber,
      fileSha256: drawingRevisions.fileSha256,
    })
    .from(drawingRevisions)
    .innerJoin(drawings, eq(drawings.id, drawingRevisions.drawingId))
    .where(
      and(
        eq(drawingRevisions.projectId, projectId),
        eq(drawingRevisions.id, revisionId),
        eq(drawings.disciplineCode, disciplineCode),
        inArray(drawingRevisions.container, ['shared', 'published']),
        isNotNull(drawingRevisions.fileSha256),
      ),
    );
  if (row === undefined || row.fileSha256 === null) return null;
  return { ...row, fileSha256: row.fileSha256 };
}

export async function insertItem(
  tx: TenantTransaction,
  scope: Scope,
  setId: string,
  drawingRevisionId: string,
  revision: NonNullable<Awaited<ReturnType<typeof sentRevision>>>,
): Promise<void> {
  await tx
    .insert(items)
    .values({
      ...revision,
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      setId,
      drawingRevisionId,
      createdBy: scope.userId,
      updatedBy: scope.userId,
    })
    // Added twice is added once.
    .onConflictDoNothing({ target: [items.tenantId, items.setId, items.drawingRevisionId] });
}

export async function deleteItem(
  tx: TenantTransaction,
  setId: string,
  itemId: string,
): Promise<boolean> {
  const gone = await tx
    .delete(items)
    .where(and(eq(items.setId, setId), eq(items.id, itemId)))
    .returning({ id: items.id });
  return gone.length > 0;
}

/** The frozen, not replaced set of this kind and discipline, other than the one given. */
export async function setInForce(
  tx: TenantTransaction,
  { projectId, kind, disciplineCode, id }: SetRow,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: sets.id })
    .from(sets)
    .where(
      and(
        eq(sets.projectId, projectId),
        eq(sets.kind, kind),
        eq(sets.disciplineCode, disciplineCode),
        eq(sets.status, 'frozen'),
        isNull(sets.supersededAt),
        ne(sets.id, id),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

/** Only a frozen set of the same kind and discipline, not replaced yet, takes the mark. */
export async function markSuperseded(
  tx: TenantTransaction,
  scope: Scope,
  set: SetRow,
  supersededId: string,
): Promise<boolean> {
  const marked = await tx
    .update(sets)
    .set({
      supersededAt: sql`now()`,
      rowVersion: sql`${sets.rowVersion} + 1`,
      updatedBy: scope.userId,
    })
    .where(
      and(
        eq(sets.projectId, scope.projectId),
        eq(sets.id, supersededId),
        eq(sets.kind, set.kind),
        eq(sets.disciplineCode, set.disciplineCode),
        eq(sets.status, 'frozen'),
        isNull(sets.supersededAt),
      ),
    )
    .returning({ id: sets.id });
  return marked.length > 0;
}

export async function freeze(tx: TenantTransaction, scope: Scope, setId: string): Promise<void> {
  await tx
    .update(sets)
    .set({
      status: 'frozen',
      frozenAt: sql`now()`,
      frozenBy: scope.userId,
      rowVersion: sql`${sets.rowVersion} + 1`,
      updatedBy: scope.userId,
    })
    .where(eq(sets.id, setId));
}
