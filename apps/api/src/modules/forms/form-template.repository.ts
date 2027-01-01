import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { TemplateRef } from './form-template.resource.js';
import {
  formDefinition,
  formVersion,
  formVersionCounter,
  formVersionDraft,
} from './persistence/schema/form-templates.schema.js';
import type { Viewer } from './template-access.js';

export type DefinitionRow = typeof formDefinition.$inferSelect;
export type ListedDefinitionRow = Awaited<
  ReturnType<FormTemplateRepository['listDefinitions']>
>[number];
export type DraftRow = typeof formVersionDraft.$inferSelect;
export type VersionRow = typeof formVersion.$inferSelect;
export type VersionSummaryRow = Omit<VersionRow, 'document'>;

export type NewVersion = Omit<typeof formVersion.$inferInsert, 'number'>;

export type ResolvedRow = Awaited<ReturnType<FormTemplateRepository['resolveForProject']>>[number];

export interface Actor extends Viewer {
  readonly tenantId: string;
  readonly userId: string;
}

/** An invited organisation never took part. */
const EVER_TOOK_PART = ['active', 'suspended', 'removed'] as const;

/**
 * The definitions a project may use: the host's, and those of an organisation that takes part in
 * it, of which a guest gets its own only.
 */
function usableIn(
  tx: TenantTransaction,
  projectId: string,
  viewer: Viewer,
  /** `now`: to choose a form for new work. `ever`: to read back what was issued. */
  when: 'now' | 'ever',
) {
  const ownerTakesPart = exists(
    tx
      .select({ one: sql`1` })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, formDefinition.ownerOrgId),
          when === 'now'
            ? and(eq(participants.status, 'active'), isNull(participants.deletedAt))
            : inArray(participants.status, [...EVER_TOOK_PART]),
        ),
      ),
  );
  return or(
    formDefinition.ownerIsHost,
    and(ownerTakesPart, viewer.isHost ? undefined : eq(formDefinition.ownerOrgId, viewer.orgId)),
  );
}

/**
 * Tenant-wide form templates. Every query runs in the caller's tenant transaction, so row
 * security keeps other tenants out. Only `resolveForProject` reads project override rows
 * (`project_id`); creating and reading them one by one is a later slice.
 */
export class FormTemplateRepository {
  async insertDefinition(
    tx: TenantTransaction,
    actor: Actor,
    input: { readonly key: string; readonly kind: string },
  ): Promise<DefinitionRow> {
    const [row] = await tx
      .insert(formDefinition)
      .values({
        ...input,
        tenantId: actor.tenantId,
        origin: 'tenant',
        ownerOrgId: actor.orgId,
        ownerIsHost: actor.isHost,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    return required(row);
  }

  async findDefinition(tx: TenantTransaction, id: string): Promise<DefinitionRow | undefined> {
    const [row] = await tx.select().from(formDefinition).where(eq(formDefinition.id, id));
    return row;
  }

  /** The organisation that owns a definition, or the definition a tenant version belongs to. */
  async findOwner(tx: TenantTransaction, ref: TemplateRef): Promise<string | undefined> {
    const owner = { ownerOrgId: formDefinition.ownerOrgId };
    const [row] =
      'definitionId' in ref
        ? await tx.select(owner).from(formDefinition).where(eq(formDefinition.id, ref.definitionId))
        : await tx
            .select(owner)
            .from(formDefinition)
            .innerJoin(formVersion, eq(formVersion.definitionId, formDefinition.id))
            .where(eq(formVersion.id, ref.versionId));
    return row?.ownerOrgId;
  }

  /**
   * The viewer's own company's, so that paging counts only what the viewer gets. Each row carries
   * the title of its draft (of its newest version where it has none) and where that version stands.
   */
  listDefinitions(
    tx: TenantTransaction,
    viewer: Viewer,
    page: { readonly limit: number; readonly after?: string | undefined },
  ) {
    const newest = tx
      .selectDistinctOn([formVersion.definitionId], {
        definitionId: formVersion.definitionId,
        number: formVersion.number,
        status: formVersion.status,
        title: sql<unknown>`${formVersion.document} -> 'title'`.as('version_title'),
      })
      .from(formVersion)
      .where(isNull(formVersion.projectId))
      .orderBy(formVersion.definitionId, desc(formVersion.number))
      .as('newest');
    return tx
      .select({
        ...getTableColumns(formDefinition),
        title: sql<unknown>`coalesce(${formVersionDraft.document} -> 'title', ${newest.title})`,
        latestNumber: newest.number,
        latestStatus: newest.status,
      })
      .from(formDefinition)
      .leftJoin(
        formVersionDraft,
        and(
          eq(formVersionDraft.definitionId, formDefinition.id),
          isNull(formVersionDraft.projectId),
        ),
      )
      .leftJoin(newest, eq(newest.definitionId, formDefinition.id))
      .where(
        and(
          // A company route shows a company its own library; the host's forms reach everyone
          // else through their projects.
          eq(formDefinition.ownerOrgId, viewer.orgId),
          page.after === undefined ? undefined : gt(formDefinition.key, page.after),
        ),
      )
      .orderBy(asc(formDefinition.key))
      .limit(page.limit);
  }

  /**
   * One published version per definition, ordered by key: the project's newest override,
   * otherwise the newest tenant version. A definition with neither is left out, and so is another
   * organisation's unless it takes part in the project: a guest gets the host's and its own, the
   * host also those of every participant.
   */
  resolveForProject(
    tx: TenantTransaction,
    projectId: string,
    viewer: Viewer,
    page: { readonly limit: number; readonly after?: string | undefined },
  ) {
    const usable = usableIn(tx, projectId, viewer, 'now');
    return tx
      .selectDistinctOn([formDefinition.key], {
        definitionId: formDefinition.id,
        key: formDefinition.key,
        kind: formDefinition.kind,
        versionId: formVersion.id,
        number: formVersion.number,
        projectId: formVersion.projectId,
        documentSha256: formVersion.documentSha256,
      })
      .from(formDefinition)
      .innerJoin(formVersion, eq(formVersion.definitionId, formDefinition.id))
      .where(
        and(
          usable,
          eq(formVersion.status, 'published'),
          or(isNull(formVersion.projectId), eq(formVersion.projectId, projectId)),
          page.after === undefined ? undefined : gt(formDefinition.key, page.after),
        ),
      )
      .orderBy(
        asc(formDefinition.key),
        sql`${formVersion.projectId} is null`,
        desc(formVersion.number),
      )
      .limit(page.limit);
  }

  /**
   * One version a project may use, whatever its status: what was filled in stays readable.
   * Undefined when it belongs to another project or to a definition the project may not use.
   */
  async findIssuedVersion(
    tx: TenantTransaction,
    projectId: string,
    viewer: Viewer,
    versionId: string,
  ): Promise<VersionRow | undefined> {
    const [row] = await tx
      .select({ version: formVersion })
      .from(formVersion)
      .innerJoin(formDefinition, eq(formVersion.definitionId, formDefinition.id))
      .where(
        and(
          eq(formVersion.id, versionId),
          or(isNull(formVersion.projectId), eq(formVersion.projectId, projectId)),
          usableIn(tx, projectId, viewer, 'ever'),
        ),
      );
    return row?.version;
  }

  async insertDraft(
    tx: TenantTransaction,
    actor: Actor,
    definitionId: string,
    document: unknown,
  ): Promise<void> {
    await tx.insert(formVersionDraft).values({
      tenantId: actor.tenantId,
      definitionId,
      document,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    });
  }

  /** `lock` holds the draft row until the transaction ends, so publishers queue. */
  async findDraft(
    tx: TenantTransaction,
    definitionId: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<DraftRow | undefined> {
    const query = tx.select().from(formVersionDraft).where(tenantDraft(definitionId));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row;
  }

  /** Undefined when the draft is missing or no longer at `expected`. */
  async replaceDraft(
    tx: TenantTransaction,
    actor: Actor,
    definitionId: string,
    expected: number,
    document: unknown,
  ): Promise<DraftRow | undefined> {
    const [row] = await tx
      .update(formVersionDraft)
      .set({
        document,
        updatedBy: actor.userId,
        updatedAt: sql`now()`,
        rowVersion: sql`${formVersionDraft.rowVersion} + 1`,
      })
      .where(and(tenantDraft(definitionId), eq(formVersionDraft.rowVersion, expected)))
      .returning();
    return row;
  }

  /**
   * Moves the draft on after a publish, so a second publisher of the same draft is stale. The
   * last editor stays who they were: publishing is not editing.
   */
  async markPublished(
    tx: TenantTransaction,
    definitionId: string,
    versionId: string,
    expected: number,
  ): Promise<boolean> {
    const rows = await tx
      .update(formVersionDraft)
      .set({
        derivedFromVersionId: versionId,
        rowVersion: sql`${formVersionDraft.rowVersion} + 1`,
      })
      .where(and(tenantDraft(definitionId), eq(formVersionDraft.rowVersion, expected)))
      .returning({ definitionId: formVersionDraft.definitionId });
    return rows.length === 1;
  }

  /** The stored documents, newest first, for the lineage rule. */
  listVersionDocuments(tx: TenantTransaction, definitionId: string) {
    return tx
      .select({ document: formVersion.document })
      .from(formVersion)
      .where(and(eq(formVersion.definitionId, definitionId), isNull(formVersion.projectId)))
      .orderBy(desc(formVersion.number));
  }

  /** Newest first, without the documents. */
  listVersions(tx: TenantTransaction, definitionId: string): Promise<VersionSummaryRow[]> {
    const { document: _document, ...columns } = getTableColumns(formVersion);
    return tx
      .select(columns)
      .from(formVersion)
      .where(and(eq(formVersion.definitionId, definitionId), isNull(formVersion.projectId)))
      .orderBy(desc(formVersion.number));
  }

  async findVersion(tx: TenantTransaction, id: string): Promise<VersionRow | undefined> {
    const [row] = await tx
      .select()
      .from(formVersion)
      .where(and(eq(formVersion.id, id), isNull(formVersion.projectId)));
    return row;
  }

  /** Inserts under the next number. The counter row is locked until commit, so no gaps. */
  async insertVersion(tx: TenantTransaction, version: NewVersion): Promise<VersionRow> {
    const { tenantId, definitionId } = version;
    await tx.insert(formVersionCounter).values({ tenantId, definitionId }).onConflictDoNothing();
    const [counter] = await tx
      .update(formVersionCounter)
      .set({ nextNumber: sql`${formVersionCounter.nextNumber} + 1` })
      .where(
        and(
          eq(formVersionCounter.definitionId, definitionId),
          isNull(formVersionCounter.projectId),
        ),
      )
      .returning({ next: formVersionCounter.nextNumber });
    const [row] = await tx
      .insert(formVersion)
      .values({ ...version, number: required(counter).next - 1 })
      .returning();
    return required(row);
  }

  /** Changes the status when it is one of `from`; undefined otherwise. */
  async changeStatus(
    tx: TenantTransaction,
    id: string,
    from: readonly VersionRow['status'][],
    change: Partial<typeof formVersion.$inferInsert>,
  ): Promise<VersionRow | undefined> {
    const [row] = await tx
      .update(formVersion)
      .set(change)
      .where(
        and(
          eq(formVersion.id, id),
          isNull(formVersion.projectId),
          inArray(formVersion.status, [...from]),
        ),
      )
      .returning();
    return row;
  }
}

const tenantDraft = (definitionId: string) =>
  and(eq(formVersionDraft.definitionId, definitionId), isNull(formVersionDraft.projectId));

function required<T>(row: T | undefined): T {
  if (row === undefined) throw new Error('A write returned no row.');
  return row;
}
