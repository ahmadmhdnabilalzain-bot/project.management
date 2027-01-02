import { and, desc, eq, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import { authorityInspections } from '../inspections/inspections.schema.js';
import { castingWindows } from './casting-windows.schema.js';

export type WindowRow = typeof castingWindows.$inferSelect;

export interface ListedWindow {
  readonly window: WindowRow;
  readonly inspectionRef: string;
  /** Who hosts the visit now: a company that took the chain over records the pour. */
  readonly hostOrgId: string;
  /** `validFrom` to the microsecond, for the cursor. */
  readonly at: string;
}

const t = castingWindows;

export class CastingWindowRepository {
  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<WindowRow | null> {
    const query = tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id)));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  /** Newest first, one more than the page so the caller knows whether there is another. */
  async list(
    tx: TenantTransaction,
    projectId: string,
    page: { readonly limit: number; readonly after?: InstantPosition; readonly id?: string },
  ): Promise<readonly ListedWindow[]> {
    const { after } = page;
    return tx
      .select({
        window: t,
        inspectionRef: authorityInspections.ref,
        hostOrgId: authorityInspections.hostOrgId,
        at: exactInstant(t.validFrom),
      })
      .from(t)
      .innerJoin(authorityInspections, eq(authorityInspections.id, t.inspectionId))
      .where(
        and(
          eq(t.projectId, projectId),
          page.id === undefined ? undefined : eq(t.id, page.id),
          after === undefined
            ? undefined
            : sql`(${t.validFrom}, ${t.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(t.validFrom), desc(t.id))
      .limit(page.limit + 1);
  }

  /** The open window of one element, locked: a new one takes its place. */
  async openOf(
    tx: TenantTransaction,
    element: {
      readonly projectId: string;
      readonly locationNodeId: string;
      readonly wbsNodeId: string | null;
    },
  ): Promise<WindowRow | null> {
    const [row] = await tx
      .select()
      .from(t)
      .where(
        and(
          eq(t.projectId, element.projectId),
          eq(t.locationNodeId, element.locationNodeId),
          sql`${t.wbsNodeId} is not distinct from ${element.wbsNodeId}::uuid`,
          eq(t.status, 'open'),
        ),
      )
      .for('update');
    return row ?? null;
  }

  async insert(tx: TenantTransaction, values: typeof castingWindows.$inferInsert): Promise<void> {
    await tx.insert(t).values(values);
  }

  async update(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof castingWindows.$inferInsert>,
  ): Promise<void> {
    await tx.update(t).set(changes).where(eq(t.id, id));
  }
}
