/**
 * W27, the state of the drawing register (design §2.3). The register has no view rule beyond row
 * security: a company counts the drawings and revisions it holds a grant on.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { drawingRevisions, drawings } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';

/** Counted in the database: a register holds thousands of drawings and no rule narrows them. */
async function counts(tx: TenantTransaction, projectId: string) {
  const [row] = await tx
    .select({
      drawings: sql<number>`count(*)::int`,
      // The published revision joins only where this company was given it.
      published: sql<number>`count(${drawingRevisions.id})::int`,
      inProgress: sql<number>`(count(*) filter (where exists (
        select 1 from drawing_revisions o where o.tenant_id = ${drawings.tenantId}
          and o.drawing_id = ${drawings.id} and o.container in ('wip', 'shared'))))::int`,
    })
    .from(drawings)
    .leftJoin(
      drawingRevisions,
      and(
        eq(drawingRevisions.tenantId, drawings.tenantId),
        eq(drawingRevisions.id, drawings.currentPublishedRevisionId),
      ),
    )
    .where(eq(drawings.projectId, projectId));
  if (row === undefined) throw new Error('A count answered no row.');
  return row;
}

export function drawingStatusWidget(database: ScopedDatabase): WidgetProvider {
  return scopedWidget('W27', database, async (tx, { projectId }) => {
    const found = await counts(tx, projectId);
    return {
      value: found.drawings,
      figures: [
        { key: 'published', value: found.published },
        { key: 'inProgress', value: found.inProgress },
      ],
    };
  });
}
