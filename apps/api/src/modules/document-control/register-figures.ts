import type { RegisterWidget, WidgetId } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { WidgetProvider, WidgetRequest } from '../dashboards/widget-provider.js';

/** Which of the records a figure counts. */
export type Counted<Row> = (row: Row) => boolean;

/** The headline and the named figures over `rows`, in the order the figures are written. */
export function figuresOf<Row, Key extends string>(
  rows: readonly Row[],
  headline: Counted<Row>,
  figures: Readonly<Record<Key, Counted<Row>>>,
): RegisterWidget<Key> {
  const count = (counted: Counted<Row>): number => rows.filter(counted).length;
  return {
    value: count(headline),
    figures: (Object.keys(figures) as Key[]).map((key) => ({ key, value: count(figures[key]) })),
  };
}

/**
 * A widget over one register, read with the caller's own seat, as the register itself is: row
 * security first, then the register's view rule. So it never counts what the caller cannot open.
 */
export function registerWidget(
  widgetId: WidgetId,
  database: ScopedDatabase,
  read: (tx: TenantTransaction, request: WidgetRequest) => Promise<RegisterWidget>,
): WidgetProvider {
  return {
    widgetId,
    accepts: [],
    read: (request) => {
      const { tenantId, orgId } = request.principal;
      const scope = { tenantId, projectId: request.projectId, partyOrgId: orgId };
      return database.withScope(scope, (tx) => read(tx, request));
    },
  };
}
