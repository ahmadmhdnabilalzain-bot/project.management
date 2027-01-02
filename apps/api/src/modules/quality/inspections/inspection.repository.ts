import type { InspectionMaterial, MaterialRequest } from '@pm/contracts';
import { and, asc, desc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import {
  inspectionAttempts,
  inspectionChecklistItems,
  inspectionMaterials,
  inspectionRequests,
  inspectionSlots,
  locationNodes,
  wbsNodes,
  wirCommentActions,
} from '../../../platform/database/schema/index.js';
import {
  exactInstant,
  type InstantPosition,
} from '../../../platform/http/cursor/instant-position.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  childWords,
  referenceWords,
  type SearchMatch,
  storedWords,
  SEARCH_LIMITS,
} from '../../../platform/search/index.js';
import { visibleInspections } from '../inspection-visibility.js';
import type { ApprovedMaterial, InspectionReach, NamedSubmittal } from './inspection.access.js';
import { notInDisciplines, sameDiscipline } from '../../../platform/database/discipline-key.sql.js';

export type RequestRow = typeof inspectionRequests.$inferSelect;
export type AttemptRow = typeof inspectionAttempts.$inferSelect;
export type ItemRow = typeof inspectionChecklistItems.$inferSelect;
export type SlotRow = typeof inspectionSlots.$inferSelect;
export type ActionRow = typeof wirCommentActions.$inferSelect;

/** A request with the path of its place, which the policy reads. */
export type StoredRequest = RequestRow & { readonly locationPath: string | null };

const AGREED = ['accepted', 'confirmed'];

/** The status a caller is shown: for the client, a redraft still has the one of its last send. */
function shownStatus(reach: InspectionReach) {
  const { status, counterpartOrgId, id, currentAttemptNo } = inspectionRequests;
  if (!reach.clientSide) return sql`${status}`;
  return sql`case when ${status} = 'draft' and ${counterpartOrgId} is not null then (
    select case when a.returned_at is not null then 'returned' else a.result end
      from inspection_attempts a
     where a.request_id = ${id} and a.attempt_no = ${currentAttemptNo} - 1)
  else ${status} end`;
}

/** `visibilityOf`, as a condition: the companies first, then the trade and the place. */
function withinReach(reach: InspectionReach) {
  const { ownerOrgId, counterpartOrgId, disciplineCode, locationNodeId, status } =
    inspectionRequests;
  const filter = visibleInspections(reach);
  const sent = and(
    isNotNull(counterpartOrgId),
    // The client goes on reading a redraft as it was last sent.
    reach.clientSide ? undefined : ne(status, 'draft'),
    filter.seesEveryRowStatus ? undefined : eq(counterpartOrgId, filter.involvedOrgId),
  );
  const company = or(eq(ownerOrgId, filter.involvedOrgId), sent);
  const at = (places: readonly string[]) =>
    places.length === 0 ? sql`false` : inArray(locationNodeId, [...places]);
  const codes = [...reach.own.keys()];
  const scope = or(
    ...[...reach.own].map(([code, places]) =>
      and(sameDiscipline(disciplineCode, code), at(places)),
    ),
    codes.length === 0
      ? at(reach.other)
      : and(notInDisciplines(disciplineCode, codes), at(reach.other)),
  );
  return and(company, scope);
}

/** Every read and write of the inspection tables. Each call runs inside `withScope`. */
export class InspectionRepository {
  async find(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<StoredRequest | null> {
    if (options.lock) {
      await tx
        .select({ id: inspectionRequests.id })
        .from(inspectionRequests)
        .where(eq(inspectionRequests.id, id))
        .for('update');
    }
    const [row] = await this.requests(tx).where(eq(inspectionRequests.id, id));
    return row ? { ...row.request, locationPath: row.locationPath } : null;
  }

  /**
   * Search's prefilter, inside the caller's reach. Of a request whose status alone they read (the
   * client side, neither its writer nor its inspector) only the reference is matched.
   */
  async matchingIds(
    tx: TenantTransaction,
    projectId: string,
    reach: InspectionReach,
    match: SearchMatch,
  ): Promise<readonly string[]> {
    const { id, ref, ownerOrgId, counterpartOrgId, status, createdAt, updatedAt } =
      inspectionRequests;
    const words = match(
      ref,
      storedWords(inspectionRequests),
      childWords(inspectionAttempts, eq(inspectionAttempts.requestId, id)),
    );
    const readsWords = or(
      eq(ownerOrgId, reach.organisationId),
      and(eq(counterpartOrgId, reach.organisationId), ne(status, 'draft')),
    );
    const rows = await tx
      .select({ id })
      .from(inspectionRequests)
      .where(
        and(
          eq(inspectionRequests.projectId, projectId),
          // Search reads under `wir:view`; material inspections are `mir` records.
          eq(inspectionRequests.kind, 'work'),
          withinReach(reach),
          reach.clientSide ? or(and(readsWords, words), match(ref, referenceWords(ref))) : words,
        ),
      )
      // Last change first. A reader of the status alone is told no sign of later work.
      .orderBy(
        desc(
          reach.clientSide
            ? sql`case when ${readsWords} then ${updatedAt} else ${createdAt} end`
            : updatedAt,
        ),
      )
      .limit(SEARCH_LIMITS.candidatesReadPerKind);
    return rows.map((row) => row.id);
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    reach: InspectionReach,
    filter: {
      readonly kind: 'work' | 'material';
      /** Only these requests. */
      readonly ids?: readonly string[] | undefined;
      readonly status?: string | undefined;
      readonly after?: InstantPosition | undefined;
    },
    limit: number,
  ): Promise<(StoredRequest & { readonly position: InstantPosition })[]> {
    const { ids, status, after } = filter;
    const rows = await this.requests(tx)
      .where(
        and(
          eq(inspectionRequests.projectId, projectId),
          eq(inspectionRequests.kind, filter.kind),
          withinReach(reach),
          ids === undefined ? undefined : inArray(inspectionRequests.id, [...ids]),
          status === undefined ? undefined : eq(shownStatus(reach), status),
          after === undefined
            ? undefined
            : sql`(${inspectionRequests.createdAt}, ${inspectionRequests.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(desc(inspectionRequests.createdAt), desc(inspectionRequests.id))
      .limit(limit);
    return rows.map((row) => ({
      ...row.request,
      locationPath: row.locationPath,
      position: { at: row.at, id: row.request.id },
    }));
  }

  private requests(tx: TenantTransaction) {
    return tx
      .select({
        request: inspectionRequests,
        locationPath: locationNodes.path,
        at: exactInstant(inspectionRequests.createdAt),
      })
      .from(inspectionRequests)
      .leftJoin(locationNodes, eq(locationNodes.id, inspectionRequests.locationNodeId))
      .$dynamic();
  }

  /** Every discipline code a current appointment of the project is limited to. */
  async appointedDisciplines(tx: TenantTransaction, projectId: string): Promise<string[]> {
    const { rows } = await tx.execute<{ code: string }>(sql`
      select distinct code
        from project_member_roles r
        join project_members m on m.id = r.project_member_id
       cross join lateral jsonb_array_elements_text(
         case when jsonb_typeof(r.abac_conditions -> 'disciplines') = 'array'
           then r.abac_conditions -> 'disciplines' else '[]'::jsonb end) as code
       where m.project_id = ${projectId} and m.deleted_at is null
       order by code`);
    return rows.map((row) => row.code);
  }

  /** The place's path, or null when the project has no such live place. */
  async locationPath(tx: TenantTransaction, projectId: string, id: string) {
    const [row] = await tx
      .select({ path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          sql`${locationNodes.deletedAt} is null`,
        ),
      );
    return row?.path ?? null;
  }

  /** Every place of the project, a removed one included: old requests still point at it. */
  places(tx: TenantTransaction, projectId: string) {
    return tx
      .select({ id: locationNodes.id, path: locationNodes.path })
      .from(locationNodes)
      .where(eq(locationNodes.projectId, projectId));
  }

  async isWbsNode(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          eq(wbsNodes.id, id),
          sql`${wbsNodes.deletedAt} is null`,
        ),
      );
    return rows.length > 0;
  }

  async insert(tx: TenantTransaction, row: typeof inspectionRequests.$inferInsert): Promise<void> {
    await tx.insert(inspectionRequests).values(row);
  }

  async update(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof inspectionRequests.$inferInsert> & {
      readonly updatedBy: string;
      readonly updatedAt: Date;
    },
  ): Promise<void> {
    await tx.update(inspectionRequests).set(changes).where(eq(inspectionRequests.id, id));
  }

  async attempt(tx: TenantTransaction, request: RequestRow): Promise<AttemptRow> {
    const [row] = await tx
      .select()
      .from(inspectionAttempts)
      .where(
        and(
          eq(inspectionAttempts.requestId, request.id),
          eq(inspectionAttempts.attemptNo, request.currentAttemptNo),
        ),
      );
    if (!row) throw new Error(`Request ${request.id} has no attempt ${request.currentAttemptNo}.`);
    return row;
  }

  attempts(tx: TenantTransaction, requestId: string): Promise<AttemptRow[]> {
    return tx
      .select()
      .from(inspectionAttempts)
      .where(eq(inspectionAttempts.requestId, requestId))
      .orderBy(asc(inspectionAttempts.attemptNo));
  }

  /** The attempts of several requests, in the order they were made. */
  attemptsOf(tx: TenantTransaction, requestIds: readonly string[]): Promise<AttemptRow[]> {
    return tx
      .select()
      .from(inspectionAttempts)
      .where(inArray(inspectionAttempts.requestId, [...requestIds]))
      .orderBy(asc(inspectionAttempts.attemptNo));
  }

  async insertAttempt(
    tx: TenantTransaction,
    attempt: typeof inspectionAttempts.$inferInsert,
    items: readonly (typeof inspectionChecklistItems.$inferInsert)[],
  ): Promise<void> {
    await tx.insert(inspectionAttempts).values(attempt);
    if (items.length > 0) await tx.insert(inspectionChecklistItems).values([...items]);
  }

  async updateAttempt(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof inspectionAttempts.$inferInsert>,
  ): Promise<void> {
    await tx.update(inspectionAttempts).set(changes).where(eq(inspectionAttempts.id, id));
  }

  items(tx: TenantTransaction, attemptId: string): Promise<ItemRow[]> {
    return tx
      .select()
      .from(inspectionChecklistItems)
      .where(eq(inspectionChecklistItems.attemptId, attemptId))
      .orderBy(asc(inspectionChecklistItems.position));
  }

  async updateItem(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof inspectionChecklistItems.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(inspectionChecklistItems)
      .set(changes)
      .where(eq(inspectionChecklistItems.id, id));
  }

  slots(tx: TenantTransaction, attemptId: string): Promise<SlotRow[]> {
    return tx
      .select()
      .from(inspectionSlots)
      .where(eq(inspectionSlots.attemptId, attemptId))
      .orderBy(asc(inspectionSlots.seq));
  }

  async insertSlot(tx: TenantTransaction, row: typeof inspectionSlots.$inferInsert) {
    await tx.insert(inspectionSlots).values(row);
  }

  /** The agreed start of the attempt each of these requests is shown at. */
  async scheduledTimes(
    tx: TenantTransaction,
    requests: readonly Pick<RequestRow, 'id' | 'currentAttemptNo'>[],
  ): Promise<ReadonlyMap<string, Date>> {
    if (requests.length === 0) return new Map();
    const rows = await tx
      .select({ requestId: inspectionAttempts.requestId, startsAt: inspectionSlots.startsAt })
      .from(inspectionAttempts)
      .innerJoin(inspectionSlots, eq(inspectionSlots.attemptId, inspectionAttempts.id))
      .where(
        and(
          or(
            ...requests.map((request) =>
              and(
                eq(inspectionAttempts.requestId, request.id),
                eq(inspectionAttempts.attemptNo, request.currentAttemptNo),
              ),
            ),
          ),
          inArray(inspectionSlots.kind, AGREED),
        ),
      );
    return new Map(rows.map((row) => [row.requestId, row.startsAt]));
  }

  /** The agreed start of each of these attempts. */
  async agreedTimes(
    tx: TenantTransaction,
    attemptIds: readonly string[],
  ): Promise<ReadonlyMap<string, Date>> {
    if (attemptIds.length === 0) return new Map();
    const rows = await tx
      .select({ attemptId: inspectionSlots.attemptId, startsAt: inspectionSlots.startsAt })
      .from(inspectionSlots)
      .where(
        and(
          inArray(inspectionSlots.attemptId, [...attemptIds]),
          inArray(inspectionSlots.kind, AGREED),
        ),
      );
    return new Map(rows.map((row) => [row.attemptId, row.startsAt]));
  }

  actions(tx: TenantTransaction, attemptId: string): Promise<ActionRow[]> {
    return tx
      .select()
      .from(wirCommentActions)
      .where(eq(wirCommentActions.attemptId, attemptId))
      .orderBy(asc(wirCommentActions.dueOn), asc(wirCommentActions.id));
  }

  /** R-51: an issued action not yet accepted, of any inspection of this activity and place. */
  async hasOpenActions(
    tx: TenantTransaction,
    element: {
      readonly projectId: string;
      readonly wbsNodeId: string;
      readonly locationNodeId: string;
      readonly kind: 'work' | 'material';
    },
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: wirCommentActions.id })
      .from(wirCommentActions)
      .innerJoin(inspectionAttempts, eq(inspectionAttempts.id, wirCommentActions.attemptId))
      .innerJoin(inspectionRequests, eq(inspectionRequests.id, inspectionAttempts.requestId))
      .where(
        and(
          eq(inspectionRequests.projectId, element.projectId),
          eq(inspectionRequests.wbsNodeId, element.wbsNodeId),
          eq(inspectionRequests.locationNodeId, element.locationNodeId),
          eq(inspectionRequests.kind, element.kind),
          sql`${wirCommentActions.issuedAt} is not null`,
          inArray(wirCommentActions.status, ['open', 'done']),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async replaceDraftActions(
    tx: TenantTransaction,
    attemptId: string,
    rows: readonly (typeof wirCommentActions.$inferInsert)[],
  ): Promise<void> {
    await tx
      .delete(wirCommentActions)
      .where(
        and(eq(wirCommentActions.attemptId, attemptId), sql`${wirCommentActions.issuedAt} is null`),
      );
    if (rows.length > 0) await tx.insert(wirCommentActions).values([...rows]);
  }

  async issueActions(tx: TenantTransaction, attemptId: string, at: Date): Promise<void> {
    await tx
      .update(wirCommentActions)
      .set({ issuedAt: at })
      .where(eq(wirCommentActions.attemptId, attemptId));
  }

  async updateAction(
    tx: TenantTransaction,
    id: string,
    changes: Partial<typeof wirCommentActions.$inferInsert>,
  ): Promise<void> {
    await tx.update(wirCommentActions).set(changes).where(eq(wirCommentActions.id, id));
  }

  async material(
    tx: TenantTransaction,
    requestId: string,
  ): Promise<Omit<InspectionMaterial, 'submittal'> | null> {
    const [row] = await tx
      .select()
      .from(inspectionMaterials)
      .where(eq(inspectionMaterials.requestId, requestId));
    if (row === undefined) return null;
    const { tenantId: _t, projectId: _p, requestId: _r, quantity, ...delivery } = row;
    return { ...delivery, quantity: Number(quantity) };
  }

  async saveMaterial(
    tx: TenantTransaction,
    owner: { tenantId: string; projectId: string; requestId: string },
    { quantity, ...delivery }: MaterialRequest,
  ): Promise<void> {
    const values = {
      materialSubmittalId: delivery.materialSubmittalId ?? null,
      noMasReason: delivery.noMasReason ?? null,
      brand: delivery.brand,
      model: delivery.model ?? null,
      batchOrHeatNo: delivery.batchOrHeatNo ?? null,
      quantity: String(quantity),
      uom: delivery.uom,
      poRef: delivery.poRef ?? null,
      deliveryRef: delivery.deliveryRef ?? null,
      damageFound: delivery.damageFound,
      damageNotes: delivery.damageNotes ?? null,
    };
    await tx
      .insert(inspectionMaterials)
      .values({ ...owner, ...values })
      .onConflictDoUpdate({
        target: [inspectionMaterials.tenantId, inspectionMaterials.requestId],
        set: values,
      });
  }

  /**
   * The approved material submittals of this project that the caller's company reads, newest
   * reference first. All of them: what this person may pick is narrowed before any list is cut.
   * Row security answers for the company only. Read only, by name: the tables belong to document
   * control.
   */
  async approvedMaterials(
    tx: TenantTransaction,
    projectId: string,
    { id }: { readonly id?: string } = {},
  ): Promise<readonly ApprovedMaterial[]> {
    const found = await tx.execute<{
      id: string;
      ref: string | null;
      title_en: string | null;
      title_ar: string | null;
      owner_org_id: string;
      created_by: string;
      discipline_code: string | null;
      location_path: string | null;
      revision_no: number;
    }>(sql`
      select * from (
        select distinct on (s.id) s.id, s.ref, r.title_en, r.title_ar, s.owner_org_id,
               s.created_by, r.discipline_code, l.path as location_path, r.state, r.revision_no
          from submittals s
          join submittal_revisions r on r.tenant_id = s.tenant_id and r.submittal_id = s.id
          left join location_nodes l
            on l.tenant_id = r.tenant_id and l.id = r.location_node_id
         where s.project_id = ${projectId} and s.kind = 'mas'
           and r.state in ('approved', 'approved_with_comments', 'returned', 'rejected')
           ${id === undefined ? sql`` : sql`and s.id = ${id}`}
         order by s.id, r.revision_no desc
      ) decided
      -- The newest decision counts: a later return or rejection ends an approval.
      where state in ('approved', 'approved_with_comments')
      order by ref desc nulls last, id`);
    return found.rows.map((row) => ({
      id: row.id,
      ref: row.ref,
      titleEn: row.title_en,
      titleAr: row.title_ar,
      ownerOrgId: row.owner_org_id,
      createdBy: row.created_by,
      disciplineCode: row.discipline_code,
      locationPath: row.location_path,
      revisionNo: row.revision_no,
    }));
  }

  /**
   * Whether the newest decision on a material submittal returned or rejected it. Row security
   * answers for the caller's company: a submittal it cannot read is not reported as ended.
   */
  async approvalHasEnded(
    tx: TenantTransaction,
    projectId: string,
    submittalId: string,
  ): Promise<boolean> {
    const { rows } = await tx.execute<{ state: string }>(sql`
      select r.state from submittals s
        join submittal_revisions r on r.tenant_id = s.tenant_id and r.submittal_id = s.id
       where s.id = ${submittalId} and s.project_id = ${projectId} and s.kind = 'mas'
         and r.state in ('approved', 'approved_with_comments', 'returned', 'rejected')
       order by r.revision_no desc
       limit 1`);
    const [newest] = rows;
    return newest?.state === 'returned' || newest?.state === 'rejected';
  }

  /** One material submittal in whatever state, or `null` when the caller's company reads none. */
  async namedSubmittal(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<NamedSubmittal | null> {
    const { rows } = await tx.execute<{
      id: string;
      ref: string | null;
      owner_org_id: string;
      created_by: string;
      discipline_code: string | null;
      location_path: string | null;
    }>(sql`
      select s.id, s.ref, s.owner_org_id, s.created_by, r.discipline_code, l.path as location_path
        from submittals s
        join submittal_revisions r on r.tenant_id = s.tenant_id and r.submittal_id = s.id
        left join location_nodes l
          on l.tenant_id = r.tenant_id and l.id = r.location_node_id
       where s.project_id = ${projectId} and s.kind = 'mas' and s.id = ${id}
       order by r.revision_no desc
       limit 1`);
    const [row] = rows;
    if (row === undefined) return null;
    return {
      id: row.id,
      ref: row.ref,
      ownerOrgId: row.owner_org_id,
      createdBy: row.created_by,
      disciplineCode: row.discipline_code,
      locationPath: row.location_path,
    };
  }
}
