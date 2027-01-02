/**
 * The content port of deviations for notifications: a deviation is shown to a reader only if their
 * own seat and row security would show it to them now. No price reaches it: the register has none.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { projects } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { statusFor, wholeContractsFor } from './deviation.sight.js';
import { deviation } from './persistence/schema.js';
import { allows } from '../variation.decisions.js';

const TYPE_LABELS = { en: 'Deviation', ar: 'انحراف عن المواصفات' } as const;

export function describeDeviations(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      if (!allows({}, { principal: seat.principal, projectId }, 'deviation:view')) return [];
      const rows = await tx
        .select({ row: deviation, projectName: projects.name })
        .from(deviation)
        .innerJoin(projects, eq(projects.id, deviation.projectId))
        .where(and(eq(deviation.projectId, projectId), inArray(deviation.id, [...ids])));
      const whole = await wholeContractsFor(tx, {
        partyType: seat.principal.partyType,
        participantId: seat.scope.participantId ?? '',
      });
      return rows.map(({ row, projectName }) => {
        const title = locale === 'ar' ? (row.titleAr ?? row.titleEn) : (row.titleEn ?? row.titleAr);
        const presentation: RecordPresentation = {
          typeLabel: TYPE_LABELS[locale],
          reference: row.ref ?? '',
          projectName,
          title: title ?? '',
          status: statusFor(whole, row),
          dueDate: null,
          deepLink: `/projects/${projectId}/deviations/${row.id}`,
        };
        return [row.id, presentation] as const;
      });
    });

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const asked = new Map<string, string[]>();
    for (const { id, projectId } of refs) {
      if (projectId) asked.set(projectId, [...(asked.get(projectId) ?? []), id]);
    }
    const shown = new Map<string, RecordPresentation>();
    if (asked.size === 0) return shown;
    const seats = await database.withTenant(tenantId, async (tx) => {
      const held: { seat: SeatPrincipal; ids: readonly string[] }[] = [];
      for (const [projectId, ids] of asked) {
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId === organisationId) held.push({ seat, ids });
      }
      return held;
    });
    for (const { seat, ids } of seats) {
      for (const [id, answer] of await within(seat, ids, locale)) shown.set(id, answer);
    }
    return shown;
  };
}
