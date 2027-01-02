/**
 * The content port of bills for notifications and My Work: a bill is shown to a reader only if
 * their own seat would read it now. Its title and state only; never an amount.
 */
import { decide } from '@pm/policy';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { projects } from '../../platform/database/schema/index.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { boqBill, boqRevision } from './persistence/schema.js';

const TYPE_LABELS = { en: 'Bill of quantities', ar: 'جدول كميات' } as const;
const REVISION = { en: 'Revision', ar: 'المراجعة' } as const;

export function describeBoqBills(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      // Row security gives a company its own bills and those sent to it. The latest revision
      // it may read stands first.
      const rows = await tx
        .select({ bill: boqBill, revision: boqRevision, projectName: projects.name })
        .from(boqBill)
        .innerJoin(boqRevision, eq(boqRevision.billId, boqBill.id))
        .innerJoin(projects, eq(projects.id, boqBill.projectId))
        .where(and(eq(boqBill.projectId, projectId), inArray(boqBill.id, [...ids])))
        .orderBy(desc(boqRevision.revisionNo));
      const shown = new Map<string, RecordPresentation>();
      for (const { bill, revision, projectName } of rows) {
        const ownerOrgId = seat.principal.orgId;
        const resource = { tenantId: bill.tenantId, projectId, ownerOrgId };
        const { effect } = decide({
          principal: seat.principal,
          permission: 'boq:view',
          resource,
        });
        if (effect !== 'allow' || shown.has(bill.id)) continue;
        shown.set(bill.id, {
          typeLabel: TYPE_LABELS[locale],
          reference: `${REVISION[locale]} ${String(revision.revisionNo)}`,
          projectName,
          title: bill.title,
          status: revision.status,
          dueDate: null,
          deepLink: `/projects/${projectId}/boq/${bill.id}`,
        });
      }
      return [...shown];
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
