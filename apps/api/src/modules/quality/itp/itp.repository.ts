import type { ItpPoint } from '@pm/contracts';
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { itp, itpPoints } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { ItpSide } from './itp.access.js';

export type ItpRow = typeof itp.$inferSelect;
export type ItpPointRow = typeof itpPoints.$inferSelect;
export type ItpChanges = Partial<
  Omit<ItpRow, 'id' | 'tenantId' | 'projectId' | 'ref' | 'ownerOrgId' | 'rowVersion'>
>;

export interface ItpFilter {
  readonly status?: string | undefined;
  readonly after?: InstantPosition | undefined;
}

/** The trades the caller reads and which companies' plans reach their side. */
export interface ItpReach extends ItpSide {
  readonly disciplines: readonly string[];
}

export class ItpRepository {
  async find(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: 'update' | 'share' } = {},
  ): Promise<ItpRow | null> {
    const query = tx.select().from(itp).where(eq(itp.id, id));
    const [row] = options.lock === undefined ? await query : await query.for(options.lock);
    return row ?? null;
  }

  points(tx: TenantTransaction, itpId: string): Promise<ItpPointRow[]> {
    return tx
      .select()
      .from(itpPoints)
      .where(eq(itpPoints.itpId, itpId))
      .orderBy(asc(itpPoints.stepNo));
  }

  async insert(tx: TenantTransaction, row: typeof itp.$inferInsert): Promise<void> {
    await tx.insert(itp).values(row);
  }

  async update(tx: TenantTransaction, id: string, changes: ItpChanges): Promise<void> {
    // The database raises `row_version`.
    await tx.update(itp).set(changes).where(eq(itp.id, id));
  }

  /** A draft is rewritten whole. */
  async replacePoints(
    tx: TenantTransaction,
    plan: Pick<ItpRow, 'id' | 'tenantId' | 'projectId'>,
    points: readonly ItpPoint[],
  ): Promise<void> {
    const { id: itpId, tenantId, projectId } = plan;
    await tx.delete(itpPoints).where(eq(itpPoints.itpId, itpId));
    if (points.length === 0) return;
    await tx
      .insert(itpPoints)
      .values(points.map((point) => ({ ...point, itpId, tenantId, projectId })));
  }

  /** The trades the project's plans name. */
  async disciplines(tx: TenantTransaction, projectId: string): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ code: itp.disciplineCode })
      .from(itp)
      .where(eq(itp.projectId, projectId));
    return rows.map((row) => row.code);
  }

  /** Newest first. The reach is part of the query, so hidden plans are not read. */
  async list(
    tx: TenantTransaction,
    projectId: string,
    reach: ItpReach,
    filter: ItpFilter,
    limit: number,
  ) {
    if (reach.disciplines.length === 0) return [];
    const theirs = or(
      eq(itp.ownerOrgId, reach.organisationId),
      reach.mainConsultant ? isNotNull(itp.submittedAt) : undefined,
      reach.clientSide ? inArray(itp.status, ['approved', 'active', 'closed']) : undefined,
    );
    const { after, status } = filter;
    const rows = await tx
      .select({ plan: itp, at: exactInstant(itp.createdAt) })
      .from(itp)
      .where(
        and(
          eq(itp.projectId, projectId),
          inArray(itp.disciplineCode, [...reach.disciplines]),
          theirs,
          status === undefined ? undefined : eq(itp.status, status),
          after === undefined
            ? undefined
            : sql`(${itp.createdAt}, ${itp.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(itp.createdAt), desc(itp.id))
      .limit(limit);
    return rows.map(({ plan, at }) => ({ ...plan, position: { at, id: plan.id } }));
  }
}
