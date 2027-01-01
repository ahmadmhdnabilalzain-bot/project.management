/** W35, who blocks whom: the open blockers the register lists to the caller, soonest needed first. */
import { type BlockersWidget, OVERSIGHT_WIDGET_ROWS } from '@pm/contracts';
import { inArray } from 'drizzle-orm';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { organisations } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { scopedWidget } from '../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../dashboards/widget-provider.js';
import { BlockerAccess } from './blocker.access.js';
import { BlockerRepository } from './blocker.repository.js';

async function namesOf(tx: TenantTransaction, ids: readonly string[]) {
  const rows = await tx
    .select({
      id: organisations.id,
      en: organisations.legalNameEn,
      ar: organisations.legalNameAr,
    })
    .from(organisations)
    .where(inArray(organisations.id, [...new Set(ids)]));
  const names = new Map(rows.map((row) => [row.id, row]));
  return (id: string) => {
    const found = names.get(id);
    if (found === undefined) throw new Error(`Organisation ${id} of a blocker cannot be named.`);
    return found;
  };
}

export function blockersWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  // The register's own visibility rule and query. The module itself is not imported: it brings
  // routes, and may be switched off.
  const repository = new BlockerRepository();
  const access = new BlockerAccess(repository);
  return scopedWidget('W35', database, async (tx, { principal, projectId }) => {
    const { visibility } = await access.authorise(tx, { principal, projectId });
    const rows = await repository.list(tx, projectId, visibility, {
      status: 'open',
      soonestFirst: true,
      limit: OVERSIGHT_WIDGET_ROWS,
    });
    const items = rows.slice(0, OVERSIGHT_WIDGET_ROWS);
    const name = await namesOf(
      tx,
      items.flatMap((item) => [item.blockedOrgId, item.blockingOrgId]),
    );
    const today = dubaiDateOf(clock.now());
    return {
      items: items.map((item) => ({
        blockerId: item.id,
        reference: item.ref,
        titleEn: item.titleEn,
        titleAr: item.titleAr,
        blockedName: name(item.blockedOrgId).en,
        blockedNameAr: name(item.blockedOrgId).ar,
        blockingName: name(item.blockingOrgId).en,
        blockingNameAr: name(item.blockingOrgId).ar,
        since: item.createdAt.toISOString(),
        neededBy: item.neededBy,
        late: item.neededBy < today,
        link: `/projects/${projectId}/blockers/${item.id}`,
      })),
      hasMore: rows.length > OVERSIGHT_WIDGET_ROWS,
    } satisfies BlockersWidget;
  });
}
