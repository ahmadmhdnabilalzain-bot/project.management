import { and, asc, desc, eq, getTableColumns, gt, isNull, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  formDefinition,
  formVersion,
  formVersionDraft,
} from './persistence/schema/form-templates.schema.js';
import type { Viewer } from './template-access.js';

/**
 * One page of the viewer's own company's library, so that paging counts only what the viewer gets.
 * Each row carries the title of its draft (of its newest version where it has none) and where that
 * version stands.
 */
export function libraryPage(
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
      and(eq(formVersionDraft.definitionId, formDefinition.id), isNull(formVersionDraft.projectId)),
    )
    .leftJoin(newest, eq(newest.definitionId, formDefinition.id))
    .where(
      and(
        // A company route shows a company its own library; the host's forms reach everyone else
        // through their projects.
        eq(formDefinition.ownerOrgId, viewer.orgId),
        page.after === undefined ? undefined : gt(formDefinition.key, page.after),
      ),
    )
    .orderBy(asc(formDefinition.key))
    .limit(page.limit);
}

export type LibraryRow = Awaited<ReturnType<typeof libraryPage>>[number];
