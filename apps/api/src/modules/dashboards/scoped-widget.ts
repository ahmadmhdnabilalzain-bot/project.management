import type { WidgetId } from '@pm/contracts';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { WidgetProvider, WidgetRequest } from './widget-provider.js';

/**
 * A widget read with the caller's own seat, as the module's own screens read: one transaction, the
 * route's project, the principal's organisation and its participation, so that row security gives a
 * card the same rows as the screen behind it.
 * Every source that reads tables goes through here, and only this file binds the scope for them.
 */
export function scopedWidget(
  widgetId: WidgetId,
  database: ScopedDatabase,
  read: (tx: TenantTransaction, request: WidgetRequest) => Promise<object>,
  { admits }: Pick<WidgetProvider, 'admits'> = {},
): WidgetProvider {
  return {
    widgetId,
    accepts: [],
    ...(admits === undefined ? {} : { admits }),
    read: (request) => {
      const { tenantId, orgId } = request.principal;
      const { projectId, participantId } = request;
      const scope = {
        tenantId,
        projectId,
        partyOrgId: orgId,
        ...(participantId === undefined ? {} : { participantId }),
      };
      // Spread, so that a source may answer with a named shape: the catalogue's schema checks it.
      return database.withScope(scope, async (tx) => ({ ...(await read(tx, request)) }));
    },
  };
}
