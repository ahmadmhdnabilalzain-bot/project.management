/**
 * W15, variations: what is waiting and what the owner has decided, as the register holds it.
 * No amount is read: the card says only that there is a price (L-062, L-086). Row security decides
 * who reads a variation, as for the register: the card counts nothing the register would not show.
 */
import { type VariationStatus, type VariationsWidget, OVERSIGHT_WIDGET_ROWS } from '@pm/contracts';
import type { DecideOptions } from '@pm/policy';
import { and, desc, eq, notInArray, sql } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { scopedWidget } from '../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../dashboards/widget-provider.js';
import { variation } from './persistence/schema.js';
import { allows } from './variation.decisions.js';

/** Waiting for the owner first, then the others still open, then the decided, newest first. */
const urgency = sql`case ${variation.status}
  when 'awaiting_owner' then 0 when 'approved' then 2 when 'rejected' then 2 else 1 end`;

async function read(tx: TenantTransaction, projectId: string): Promise<VariationsWidget> {
  const rows = await tx
    .select({
      variationId: variation.id,
      reference: variation.ref,
      titleEn: variation.titleEn,
      titleAr: variation.titleAr,
      status: variation.status,
      daysClaimed: variation.timeEffectDaysClaimed,
      affectsCompletion: variation.affectsCompletion,
      hasCost: variation.hasCost,
    })
    .from(variation)
    .where(
      and(eq(variation.projectId, projectId), notInArray(variation.status, ['draft', 'withdrawn'])),
    )
    .orderBy(urgency, desc(variation.createdAt), desc(variation.id))
    .limit(OVERSIGHT_WIDGET_ROWS + 1);
  return {
    items: rows.slice(0, OVERSIGHT_WIDGET_ROWS).map((row) => ({
      ...row,
      status: row.status as VariationStatus,
      link: `/projects/${projectId}/variations/${row.variationId}`,
    })),
    hasMore: rows.length > OVERSIGHT_WIDGET_ROWS,
  };
}

export function variationsWidget(
  database: ScopedDatabase,
  policy: DecideOptions = {},
): WidgetProvider {
  // The register's own decision.
  const admits: WidgetProvider['admits'] = (principal, projectId) =>
    allows(policy, { principal, projectId }, 'variation:view');
  return scopedWidget('W15', database, (tx, { projectId }) => read(tx, projectId), { admits });
}
