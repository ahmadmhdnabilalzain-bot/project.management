/**
 * W08, non-conformance reports: where the reports of the register stand. The figures are taken with
 * the list's own filter, so the card never counts a report the register would not show.
 */
import { NCR_STATUSES, type NcrSeverity, type NcrStatus } from '@pm/contracts';
import { type DecideOptions, decide, type Principal } from '@pm/policy';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { Clock } from '../../../platform/events/clock.js';
import { figuresOf } from '../../dashboards/register-figures.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { anywhereResource } from '../inspections/inspection.access.js';
import { InspectionRepository } from '../inspections/inspection.repository.js';
import { ncrReachOf } from './ncr.access.js';
import { NcrRepository } from './ncr.repository.js';

/** Issued and not yet closed or withdrawn. */
const OPEN: ReadonlySet<NcrStatus> = new Set(
  NCR_STATUSES.filter(
    (status) => !['draft', 'closed', 'effectiveness_checked', 'void'].includes(status),
  ),
);

interface Tally {
  readonly status: string;
  readonly severity: string;
  readonly dueAt: Date | null;
}

export function ncrWidget(
  database: ScopedDatabase,
  clock: Clock,
  policy?: DecideOptions,
): WidgetProvider {
  const repository = new NcrRepository();
  const places = new InspectionRepository();
  // The register's own guard.
  const admits = (principal: Principal, projectId: string) => {
    const resource = anywhereResource(principal, projectId, 'ncr:view');
    const options = policy === undefined ? {} : { options: policy };
    return decide({ principal, permission: 'ncr:view', resource, ...options }).effect === 'allow';
  };
  return scopedWidget(
    'W08',
    database,
    async (tx, { principal, projectId }) => {
      const reach = ncrReachOf(principal, projectId, await places.places(tx, projectId));
      const reports: Tally[] = await repository.tallies(tx, projectId, reach);
      const now = clock.now();
      const is =
        (...wanted: NcrStatus[]) =>
        ({ status }: Tally) =>
          (wanted as string[]).includes(status);
      const open = ({ status }: Tally) => OPEN.has(status as NcrStatus);
      // The date of a report is the date its first answer is due.
      const toAnswer = is('issued', 'acknowledged');
      const critical: NcrSeverity = 'critical';
      return figuresOf(reports, open, {
        toAnswer,
        answerLate: (report) => toAnswer(report) && report.dueAt !== null && report.dueAt < now,
        toAccept: is('rca_proposed'),
        toRectify: is('accepted'),
        toClose: is('rectified', 're_inspection'),
        critical: (report) => open(report) && report.severity === critical,
      });
    },
    { admits },
  );
}
