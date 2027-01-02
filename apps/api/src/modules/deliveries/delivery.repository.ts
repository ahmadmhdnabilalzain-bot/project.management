import { type DeliveryStatus, type PartyClass, partyClassOf, type PartyType } from '@pm/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  not,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  attachments,
  deliveries,
  deliveryLines,
  participants,
  projects,
  wbsNodes,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import type { DeliveryScope } from './delivery.access.js';

export type DeliveryRow = typeof deliveries.$inferSelect;
export type DeliveryLineRow = typeof deliveryLines.$inferSelect;
export type NewDeliveryLine = typeof deliveryLines.$inferInsert;

/** The record type a delivery's files are kept under. */
export const DELIVERY_RECORD_TYPE = 'delivery';

/** The classes of company that can hold goods; a consultant or an authority never does. */
const HOLDS_GOODS: ReadonlySet<PartyClass> = new Set(['contractor', 'subcontractor', 'supplier']);

export interface DeliveryFilter {
  readonly status?: DeliveryStatus | undefined;
  /** Still expected and dated before this day. */
  readonly lateBefore?: string | undefined;
  readonly notLateFrom?: string | undefined;
  readonly holderOrgId?: string | undefined;
  readonly packageId?: string | undefined;
  /** The expected day, both ends included. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly approvalState?: 'linked' | 'unlinked' | undefined;
  readonly after?: InstantPosition | undefined;
}

const inScope = (scope: DeliveryScope) =>
  scope === null
    ? undefined
    : or(
        eq(deliveries.ownerOrgId, scope.organisationId),
        eq(deliveries.holderOrgId, scope.organisationId),
      );

const wbsAbove = alias(wbsNodes, 'wbs_above');

/** What stands on the node of the work tree or anywhere under it. */
const underNode = (nodeId: string) => sql`exists (
  select 1 from wbs_nodes root
    join wbs_nodes node on node.project_id = root.project_id
     and (node.id = root.id or starts_with(node.path, root.path || '/'))
   where root.id = ${nodeId} and root.project_id = ${deliveries.projectId}
     and node.id = ${deliveries.wbsNodeId})`;

const someLineUnlinked = sql`exists (
  select 1 from delivery_lines line
   where line.delivery_id = ${deliveries.id} and line.material_submittal_id is null)`;

/** What the caller asked to narrow its own list to. */
function narrowedBy(filter: DeliveryFilter) {
  const { holderOrgId, packageId, from, to, approvalState } = filter;
  return and(
    holderOrgId === undefined ? undefined : eq(deliveries.holderOrgId, holderOrgId),
    packageId === undefined ? undefined : underNode(packageId),
    from === undefined ? undefined : gte(deliveries.expectedOn, from),
    to === undefined ? undefined : lte(deliveries.expectedOn, to),
    approvalState === 'unlinked' ? someLineUnlinked : undefined,
    approvalState === 'linked' ? not(someLineUnlinked) : undefined,
  );
}

export class DeliveryRepository {
  /** The delivery when it is in the caller's scope; `null` reads as "not found". */
  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    scope: DeliveryScope,
    options: { readonly lock?: boolean } = {},
  ): Promise<DeliveryRow | null> {
    const query = tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.projectId, projectId), eq(deliveries.id, id), inScope(scope)));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  list(
    tx: TenantTransaction,
    projectId: string,
    scope: DeliveryScope,
    filter: DeliveryFilter,
    limit: number,
  ) {
    const { status, lateBefore, notLateFrom, after } = filter;
    return tx
      .select({ row: deliveries, at: exactInstant(deliveries.createdAt) })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.projectId, projectId),
          inScope(scope),
          narrowedBy(filter),
          status === undefined ? undefined : eq(deliveries.status, status),
          lateBefore === undefined
            ? undefined
            : and(eq(deliveries.status, 'expected'), lt(deliveries.expectedOn, lateBefore)),
          notLateFrom === undefined
            ? undefined
            : sql`(${deliveries.status} <> 'expected' or ${deliveries.expectedOn} >= ${notLateFrom})`,
          after === undefined
            ? undefined
            : sql`(${deliveries.createdAt}, ${deliveries.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(limit);
  }

  /**
   * The companies the deliveries in the caller's scope are held by, and the work they stand on
   * with everything above it: choosing a package shows what is under it.
   */
  async registerValues(tx: TenantTransaction, projectId: string, scope: DeliveryScope) {
    const rows = await tx
      .selectDistinct({ holderOrgId: deliveries.holderOrgId, nodeId: wbsAbove.id })
      .from(deliveries)
      .innerJoin(wbsNodes, eq(wbsNodes.id, deliveries.wbsNodeId))
      .innerJoin(
        wbsAbove,
        and(
          eq(wbsAbove.projectId, wbsNodes.projectId),
          sql`(${wbsAbove.id} = ${wbsNodes.id} or starts_with(${wbsNodes.path}, ${wbsAbove.path} || '/'))`,
        ),
      )
      .where(and(eq(deliveries.projectId, projectId), inScope(scope)));
    return {
      holderIds: [...new Set(rows.map((row) => row.holderOrgId))],
      nodeIds: new Set(rows.map((row) => row.nodeId)),
    };
  }

  /** Per delivery: how many lines it has and how many name no material. */
  async lineCounts(tx: TenantTransaction, deliveryIds: readonly string[]) {
    if (deliveryIds.length === 0) return new Map<string, { lines: number; unlinked: number }>();
    const rows = await tx
      .select({
        deliveryId: deliveryLines.deliveryId,
        lines: count(),
        unlinked: sql<number>`count(*) filter (where ${isNull(deliveryLines.materialSubmittalId)})::int`,
      })
      .from(deliveryLines)
      .where(inArray(deliveryLines.deliveryId, [...deliveryIds]))
      .groupBy(deliveryLines.deliveryId);
    return new Map(rows.map(({ deliveryId, ...counts }) => [deliveryId, counts]));
  }

  lines(tx: TenantTransaction, deliveryId: string): Promise<DeliveryLineRow[]> {
    return tx
      .select()
      .from(deliveryLines)
      .where(eq(deliveryLines.deliveryId, deliveryId))
      .orderBy(asc(deliveryLines.lineNo));
  }

  async insert(tx: TenantTransaction, row: typeof deliveries.$inferInsert): Promise<void> {
    await tx.insert(deliveries).values(row);
  }

  async update(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof deliveries.$inferInsert>,
  ): Promise<void> {
    await tx.update(deliveries).set(changes).where(eq(deliveries.id, id));
  }

  async replaceLines(
    tx: TenantTransaction,
    deliveryId: string,
    lines: readonly NewDeliveryLine[],
  ): Promise<void> {
    await tx.delete(deliveryLines).where(eq(deliveryLines.deliveryId, deliveryId));
    await tx.insert(deliveryLines).values([...lines]);
  }

  async updateLine(
    tx: TenantTransaction,
    id: string,
    changes: Partial<NewDeliveryLine>,
  ): Promise<void> {
    await tx.update(deliveryLines).set(changes).where(eq(deliveryLines.id, id));
  }

  async findLine(
    tx: TenantTransaction,
    deliveryId: string,
    lineId: string,
  ): Promise<DeliveryLineRow | null> {
    const [row] = await tx
      .select()
      .from(deliveryLines)
      .where(and(eq(deliveryLines.deliveryId, deliveryId), eq(deliveryLines.id, lineId)));
    return row ?? null;
  }

  async lineOfInspection(
    tx: TenantTransaction,
    projectId: string,
    inspectionId: string,
  ): Promise<DeliveryLineRow | null> {
    const [row] = await tx
      .select()
      .from(deliveryLines)
      .where(
        and(eq(deliveryLines.projectId, projectId), eq(deliveryLines.inspectionId, inspectionId)),
      );
    return row ?? null;
  }

  /** Which of these inspections already decide on a line. */
  async linkedInspections(
    tx: TenantTransaction,
    inspectionIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (inspectionIds.length === 0) return new Map();
    const rows = await tx
      .select({ lineId: deliveryLines.id, inspectionId: deliveryLines.inspectionId })
      .from(deliveryLines)
      .where(inArray(deliveryLines.inspectionId, [...inspectionIds]));
    return new Map(rows.flatMap((r) => (r.inspectionId ? [[r.inspectionId, r.lineId]] : [])));
  }

  /**
   * The companies on record only whose goods this company may record: all of them for an active
   * main contractor, none for anyone else (L-061, design section 4).
   */
  async recordOnlyHolders(
    tx: TenantTransaction,
    projectId: string,
    actorOrgId: string,
  ): Promise<readonly string[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        accessMode: participants.accessMode,
        partyType: participants.partyType,
        status: participants.status,
      })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)));
    const active = rows.filter((row) => row.status === 'active');
    const isMainContractor = active.some(
      (row) => row.organisationId === actorOrgId && row.partyType === 'main_contractor',
    );
    if (!isMainContractor) return [];
    const onRecord = active.filter((row) => row.accessMode === 'record_only');
    const holders = onRecord.filter((row) =>
      HOLDS_GOODS.has(partyClassOf(row.partyType as PartyType)),
    );
    return [...new Set(holders.map((row) => row.organisationId))];
  }

  /** Whether a scanned, clean file is attached: the photo or scan of the delivery note. */
  async hasCleanFile(tx: TenantTransaction, deliveryId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          eq(attachments.recordType, DELIVERY_RECORD_TYPE),
          eq(attachments.recordId, deliveryId),
          eq(attachments.status, 'clean'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async projectName(tx: TenantTransaction, projectId: string): Promise<string> {
    const [row] = await tx
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row?.name ?? '';
  }
}
