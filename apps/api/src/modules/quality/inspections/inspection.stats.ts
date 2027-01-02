/**
 * W07, inspection requests: where the requests of the register stand. Material inspections (MIR)
 * are not built, so only work inspection requests are counted. The figures are taken with the
 * list's own filter, so the card never counts a request the register would not show.
 */
import { type DecideOptions, decide, type Principal } from '@pm/policy';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { figuresOf } from '../../dashboards/register-figures.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { anywhereResource, reachOf } from './inspection.access.js';
import { InspectionRepository } from './inspection.repository.js';

export function inspectionsWidget(
  database: ScopedDatabase,
  policy?: DecideOptions,
): WidgetProvider {
  const repository = new InspectionRepository();
  // The register's own guard. `mir:view` alone opens nothing yet.
  const admits = (principal: Principal, projectId: string) => {
    const resource = anywhereResource(principal, projectId, 'wir:view');
    const options = policy === undefined ? {} : { options: policy };
    return decide({ principal, permission: 'wir:view', resource, ...options }).effect === 'allow';
  };
  return scopedWidget(
    'W07',
    database,
    async (tx, { principal, projectId }) => {
      const places = await repository.places(tx, projectId);
      const reach = reachOf(principal, projectId, places);
      const statuses = await repository.shownStatuses(tx, projectId, reach);
      const is =
        (...wanted: string[]) =>
        (status: string) =>
          wanted.includes(status);
      return figuresOf(statuses, is('submitted', 'scheduled'), {
        toBook: is('submitted'),
        booked: is('scheduled'),
        sentBack: is('returned'),
        approved: is('approved', 'approved_with_comments'),
        rejected: is('rejected'),
      });
    },
    { admits },
  );
}
