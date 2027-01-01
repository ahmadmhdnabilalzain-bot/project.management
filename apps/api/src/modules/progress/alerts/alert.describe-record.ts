/**
 * The alerts' content port for notifications. The record is "the delay alerts of a project" (its id
 * is the project's); a reader is shown how many they may see now, or nothing at all.
 */
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { alertReaders } from './alert-readers.js';
import { AlertRepository } from './alert.repository.js';

const LABEL = { en: 'Delay alerts', ar: 'تنبيهات التأخير' } as const;
const TITLE = {
  en: (count: number) => `Open delay alerts: ${String(count)}`,
  ar: (count: number) => `تنبيهات التأخير المفتوحة: ${String(count)}`,
} as const;
const SEVERITIES = ['missed', 'at_risk', 'watch'] as const;

export function describeProgressAlerts(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);
  const alerts = new AlertRepository();
  const readers = alertReaders(database);

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const shown = new Map<string, RecordPresentation>();
    // In turn: each project is read in its own scope.
    for (const projectId of new Set(refs.map((ref) => ref.id))) {
      const seat = await database.withTenant(tenantId, (tx) =>
        seatOf(tx, { tenantId, userId, projectId }),
      );
      if (seat?.principal.orgId !== organisationId) continue;
      const readerOf = await readers(tenantId, projectId);
      const maySee = await readerOf(seat.principal);
      await database.withScope(seat.scope, async (tx) => {
        const visible = (await alerts.open(tx, projectId)).filter(maySee);
        const project = await alerts.project(tx, projectId);
        const worst = SEVERITIES.find((severity) =>
          visible.some((alert) => alert.severity === severity),
        );
        if (worst === undefined || project === null) return;
        shown.set(projectId, {
          typeLabel: LABEL[locale],
          reference: project.code ?? project.name,
          projectName: project.name,
          title: TITLE[locale](visible.length),
          status: worst,
          dueDate: null,
          deepLink: `/projects/${projectId}/progress`,
        });
      });
    }
    return shown;
  };
}
