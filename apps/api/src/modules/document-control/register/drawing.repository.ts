import type { DrawingType } from '@pm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { locationNodes } from '../../../platform/database/schema/project-structure.js';
import { participants } from '../../../platform/database/schema/participants.js';
import { users } from '../../../platform/database/schema/users.js';
import { recordPartyGrant } from '../../../platform/grants/record-party-grant.schema.js';
import { drawingRevisions, drawings } from './drawings.schema.js';
import type { DrawingPosition } from './drawing-cursor.js';
import type { Container } from './drawing-rules.js';
import { DRAWING_KINDS } from '../submittals/domain/submittal-requirements.js';
import { submittalRevisions, submittals } from '../submittals/submittal.schema.js';
import { inDisciplines } from '../../../platform/database/discipline-key.sql.js';

/**
 * The register's queries. Every method runs in the caller's `withScope` transaction, so row
 * security limits each one to the tenant and project, and revisions to what the company holds.
 */

export type RevisionRow = typeof drawingRevisions.$inferSelect;
type DrawingInsert = typeof drawings.$inferInsert;
type RevisionInsert = typeof drawingRevisions.$inferInsert;

export interface DrawingFilter {
  /** Only these drawings. */
  readonly ids?: readonly string[] | undefined;
  readonly disciplineCodes?: readonly string[] | undefined;
  readonly drawingTypes?: readonly DrawingType[] | undefined;
  readonly containers?: readonly Container[] | undefined;
  readonly q?: string | undefined;
  /** The position after which the page starts. */
  readonly after?: DrawingPosition | undefined;
  readonly limit: number;
}

const drawingWithOriginator = {
  drawing: drawings,
  /** The update time with every digit the database holds, for the cursor. */
  position: sql<string>`to_char(${drawings.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  originatorName: organisations.legalNameEn,
  current: {
    id: drawingRevisions.id,
    code: drawingRevisions.code,
    statusCode: drawingRevisions.statusCode,
    publishedAt: drawingRevisions.publishedAt,
  },
  /** Of the revisions this company holds, as row security gives them: newest first. */
  sheetNumber: sql<string | null>`(select s.sheet_number from drawing_revisions s
    where s.tenant_id = ${drawings.tenantId} and s.drawing_id = ${drawings.id}
      and s.sheet_number is not null order by s.seq desc limit 1)`,
  /** A revision in work or out for review; the originator holds them all. */
  hasOpenRevision: sql<boolean>`exists (select 1 from drawing_revisions o
    where o.tenant_id = ${drawings.tenantId} and o.drawing_id = ${drawings.id}
      and o.container in ('wip', 'shared'))`,
};

/** `%`, `_` and `\` typed by a person are text, not wildcards. */
const containing = (words: string): string => `%${words.replaceAll(/[\\%_]/g, '\\$&')}%`;

function selectDrawings(tx: TenantTransaction) {
  return tx
    .select(drawingWithOriginator)
    .from(drawings)
    .innerJoin(
      organisations,
      and(eq(organisations.tenantId, drawings.tenantId), eq(organisations.id, drawings.ownerOrgId)),
    )
    .leftJoin(
      drawingRevisions,
      and(
        eq(drawingRevisions.tenantId, drawings.tenantId),
        eq(drawingRevisions.id, drawings.currentPublishedRevisionId),
      ),
    )
    .$dynamic();
}

export type DrawingRecord = Awaited<ReturnType<typeof listDrawings>>[number];

export async function listDrawings(tx: TenantTransaction, filter: DrawingFilter) {
  const { after, containers } = filter;
  const wanted: (SQL | undefined)[] = [
    filter.ids === undefined ? undefined : inArray(drawings.id, [...filter.ids]),
    filter.disciplineCodes === undefined
      ? undefined
      : inDisciplines(drawings.disciplineCode, filter.disciplineCodes),
    filter.drawingTypes === undefined
      ? undefined
      : inArray(drawings.drawingType, [...filter.drawingTypes]),
    // A revision the company holds no grant on is not there for this query either.
    containers === undefined
      ? undefined
      : sql`exists (select 1 from drawing_revisions r where r.tenant_id = ${drawings.tenantId}
          and r.drawing_id = ${drawings.id} and r.container in ${[...containers]})`,
    filter.q === undefined
      ? undefined
      : or(
          ilike(drawings.ref, containing(filter.q)),
          ilike(drawings.titleEn, containing(filter.q)),
          ilike(drawings.titleAr, containing(filter.q)),
          // Found only through a revision this company was given.
          sql`exists (select 1 from drawing_revisions s
            where s.tenant_id = ${drawings.tenantId} and s.drawing_id = ${drawings.id}
              and s.sheet_number ilike ${containing(filter.q)})`,
        ),
    after === undefined
      ? undefined
      : or(
          sql`${drawings.updatedAt} < ${after.updatedAt}::timestamptz`,
          and(
            sql`${drawings.updatedAt} = ${after.updatedAt}::timestamptz`,
            gt(drawings.ref, after.number),
          ),
        ),
  ];
  return selectDrawings(tx)
    .where(and(...wanted))
    .orderBy(desc(drawings.updatedAt), asc(drawings.ref))
    .limit(filter.limit);
}

export async function findDrawing(tx: TenantTransaction, id: string) {
  const rows = await selectDrawings(tx).where(eq(drawings.id, id));
  return rows[0];
}

/** Locks the register row, so two changes to one drawing run one after the other. */
export async function lockDrawing(tx: TenantTransaction, id: string) {
  const rows = await tx.select().from(drawings).where(eq(drawings.id, id)).for('update');
  return rows[0];
}

/** Keeps the register row from changing under the caller, without keeping other readers out. */
export async function holdDrawing(tx: TenantTransaction, id: string): Promise<void> {
  await tx.select({ id: drawings.id }).from(drawings).where(eq(drawings.id, id)).for('share');
}

export async function insertDrawing(tx: TenantTransaction, row: DrawingInsert): Promise<void> {
  await tx.insert(drawings).values(row);
}

/** The drawing turns contract; the caller holds its row lock. */
export async function issueForConstruction(
  tx: TenantTransaction,
  drawingId: string,
  userId: string,
): Promise<void> {
  await tx
    .update(drawings)
    .set({
      drawingType: 'ifc',
      revisionPhase: 'contract',
      constructionIssuedAt: sql`now()`,
      constructionIssuedBy: userId,
      version: sql`${drawings.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: userId,
    })
    .where(eq(drawings.id, drawingId));
}

export async function displayNameOf(
  tx: TenantTransaction,
  userId: string,
): Promise<string | undefined> {
  const [person] = await tx
    .select({ name: users.displayName })
    .from(users)
    .where(eq(users.id, userId));
  return person?.name;
}

export async function setCurrentRevision(
  tx: TenantTransaction,
  drawingId: string,
  revisionId: string | null,
  userId: string,
): Promise<void> {
  await tx
    .update(drawings)
    .set({
      currentPublishedRevisionId: revisionId,
      version: sql`${drawings.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: userId,
    })
    .where(eq(drawings.id, drawingId));
}

export async function listRevisions(tx: TenantTransaction, drawingId: string) {
  return tx
    .select()
    .from(drawingRevisions)
    .where(eq(drawingRevisions.drawingId, drawingId))
    .orderBy(desc(drawingRevisions.seq));
}

/** The revision and its drawing, as far as the company holds a grant on the revision. */
export function selectRevisionWithDrawing(tx: TenantTransaction, revisionId: string) {
  return tx
    .select({ revision: drawingRevisions, drawing: drawings })
    .from(drawingRevisions)
    .innerJoin(
      drawings,
      and(
        eq(drawings.tenantId, drawingRevisions.tenantId),
        eq(drawings.id, drawingRevisions.drawingId),
      ),
    )
    .where(eq(drawingRevisions.id, revisionId))
    .$dynamic();
}

/**
 * Locks a revision row. An upload locks it too, so no file can appear between the check of the
 * files and the move.
 */
export async function lockRevision(tx: TenantTransaction, id: string): Promise<void> {
  await tx
    .select({ id: drawingRevisions.id })
    .from(drawingRevisions)
    .where(eq(drawingRevisions.id, id))
    .for('update');
}

/** Keeps a revision from changing under the caller, without keeping other readers out. */
export async function holdRevision(tx: TenantTransaction, id: string): Promise<void> {
  await tx
    .select({ id: drawingRevisions.id })
    .from(drawingRevisions)
    .where(eq(drawingRevisions.id, id))
    .for('share');
}

/** No `RETURNING`: the row is hidden from its own inserter until the originator grant exists. */
export async function insertRevision(tx: TenantTransaction, row: RevisionInsert): Promise<void> {
  await tx.insert(drawingRevisions).values(row);
}

/** Whether the id names a revision of a drawing submittal that the company owns. */
export async function isDrawingSubmittal(
  tx: TenantTransaction,
  owner: { readonly projectId: string; readonly orgId: string },
  submittalRevisionId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: submittalRevisions.id })
    .from(submittalRevisions)
    .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
    .where(
      and(
        eq(submittalRevisions.projectId, owner.projectId),
        eq(submittalRevisions.ownerOrgId, owner.orgId),
        eq(submittalRevisions.id, submittalRevisionId),
        inArray(submittals.kind, [...DRAWING_KINDS]),
      ),
    );
  return rows.length > 0;
}

export async function updateRevision(
  tx: TenantTransaction,
  id: string,
  changes: Partial<RevisionInsert>,
  userId: string,
): Promise<void> {
  await tx
    .update(drawingRevisions)
    .set({
      ...changes,
      version: sql`${drawingRevisions.version} + 1`,
      updatedAt: sql`now()`,
      updatedBy: userId,
    })
    .where(eq(drawingRevisions.id, id));
}

/** True while the company is an active or suspended participant of the project: it may read. */
export async function takesPart(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, orgId),
        sql`${participants.status} in ('active', 'suspended')`,
        sql`${participants.deletedAt} is null`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** The company's kinds of participation on the project that are active. */
export async function activePartyTypes(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ partyType: participants.partyType })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, orgId),
        eq(participants.status, 'active'),
        sql`${participants.deletedAt} is null`,
      ),
    );
  return rows.map((row) => row.partyType);
}

/** A building has tens of places, not thousands: the list is not paged. */
const MAX_LOCATIONS = 1000;

/**
 * The companies a record can be granted to: with a login, and by default invited or active. A
 * suspended company is not one of them, so it never holds up a share or a publish.
 */
export async function companiesWithLogin(
  tx: TenantTransaction,
  projectId: string,
  statuses: readonly ('invited' | 'active')[] = ['invited', 'active'],
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.accessMode, 'user'),
        inArray(participants.status, [...statuses]),
        sql`${participants.deletedAt} is null`,
      ),
    );
  return rows.map((row) => row.orgId);
}

/** The companies that hold a grant on a record the caller holds too. */
export async function holders(
  tx: TenantTransaction,
  recordType: string,
  recordId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ orgId: recordPartyGrant.orgId })
    .from(recordPartyGrant)
    .where(
      and(eq(recordPartyGrant.recordType, recordType), eq(recordPartyGrant.recordId, recordId)),
    );
  return rows.map((row) => row.orgId);
}

/**
 * The company's drawings that are published, or out for review and so perhaps being published
 * right now, after `after` in ID order. The caller locks each one to learn which it is.
 */
export async function drawingsToIssueOf(
  tx: TenantTransaction,
  ownerOrgId: string,
  after: string | undefined,
  limit: number,
): Promise<string[]> {
  const rows = await tx
    .select({ id: drawings.id })
    .from(drawings)
    .where(
      and(
        eq(drawings.ownerOrgId, ownerOrgId),
        or(
          isNotNull(drawings.currentPublishedRevisionId),
          // The originator holds every revision of its drawing, so row security hides none.
          sql`exists (select 1 from drawing_revisions s
            where s.tenant_id = ${drawings.tenantId} and s.drawing_id = ${drawings.id}
              and s.container = 'shared')`,
        ),
        after === undefined ? undefined : gt(drawings.id, after),
      ),
    )
    .orderBy(asc(drawings.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

/** The companies that have a drawing on the project. */
export async function drawingOriginators(tx: TenantTransaction): Promise<string[]> {
  const rows = await tx.selectDistinct({ orgId: drawings.ownerOrgId }).from(drawings);
  return rows.map((row) => row.orgId);
}

/** The live places of the project, in tree order. */
export async function listLocations(tx: TenantTransaction, projectId: string) {
  return tx
    .select({
      id: locationNodes.id,
      code: locationNodes.code,
      nameEn: locationNodes.nameEn,
      nameAr: locationNodes.nameAr,
      path: locationNodes.path,
    })
    .from(locationNodes)
    .where(and(eq(locationNodes.projectId, projectId), isNull(locationNodes.deletedAt)))
    .orderBy(asc(locationNodes.path))
    .limit(MAX_LOCATIONS);
}

/** The companies of {@link companiesWithLogin} by name. */
export async function companyNames(tx: TenantTransaction, orgIds: readonly string[]) {
  if (orgIds.length === 0) return [];
  return tx
    .select({ organisationId: organisations.id, name: organisations.legalNameEn })
    .from(organisations)
    .where(inArray(organisations.id, [...orgIds]))
    .orderBy(asc(organisations.legalNameEn));
}
