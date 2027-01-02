/** The hours entries, and the facts of incidents the figures count. */
import { and, asc, eq, gte, inArray, isNull, lte, max, ne, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  incidentCases,
  incidents,
  manHours,
  participants,
} from '../../../platform/database/schema/index.js';

export type ManHoursRow = typeof manHours.$inferSelect;
export type NewManHours = typeof manHours.$inferInsert;

export interface ProjectCompany {
  readonly organisationId: string;
  readonly participantId: string;
  readonly partyType: string;
  readonly accessMode: string;
  readonly status: string;
}

export interface CountedCase {
  readonly organisationId: string;
  readonly injuryClass: string;
  readonly open: boolean;
}

export interface CountedNearMiss {
  readonly organisationId: string;
  readonly open: boolean;
}

/** Dubai days, both included. */
export interface Days {
  readonly first: string;
  readonly last: string;
}

const occurredOn = sql<string>`(${incidents.occurredAt} at time zone 'Asia/Dubai')::date`;
const open = sql<boolean>`${incidents.status} <> 'closed'`;

const within = (projectId: string, days: Days) =>
  and(
    eq(incidents.projectId, projectId),
    ne(incidents.status, 'void'),
    sql`${occurredOn} between ${days.first} and ${days.last}`,
  );

export class StatisticsRepository {
  companies(tx: TenantTransaction, projectId: string): Promise<ProjectCompany[]> {
    return tx
      .select({
        organisationId: participants.organisationId,
        participantId: participants.id,
        partyType: participants.partyType,
        accessMode: participants.accessMode,
        status: participants.status,
      })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          ne(participants.status, 'removed'),
          isNull(participants.deletedAt),
        ),
      );
  }

  /** The entries of the months, of some companies or of all. */
  entries(
    tx: TenantTransaction,
    projectId: string,
    filter: { readonly days?: Days | undefined; readonly organisations?: readonly string[] },
  ): Promise<ManHoursRow[]> {
    const { days, organisations } = filter;
    return tx
      .select()
      .from(manHours)
      .where(
        and(
          eq(manHours.projectId, projectId),
          days && gte(manHours.periodStart, days.first),
          days && lte(manHours.periodStart, days.last),
          organisations && inArray(manHours.organisationId, [...organisations]),
        ),
      )
      .orderBy(asc(manHours.periodStart), asc(manHours.organisationId));
  }

  async entry(
    tx: TenantTransaction,
    projectId: string,
    entryId: string,
  ): Promise<ManHoursRow | undefined> {
    const rows = await tx
      .select()
      .from(manHours)
      .where(and(eq(manHours.projectId, projectId), eq(manHours.id, entryId)));
    return rows[0];
  }

  /** False when the company already has an entry for the month. */
  async add(tx: TenantTransaction, row: NewManHours): Promise<boolean> {
    const added = await tx
      .insert(manHours)
      .values(row)
      .onConflictDoNothing({
        target: [
          manHours.tenantId,
          manHours.projectId,
          manHours.organisationId,
          manHours.periodStart,
        ],
      })
      .returning({ id: manHours.id });
    return added.length === 1;
  }

  /** False when the entry moved on since `rowVersion`. */
  async change(
    tx: TenantTransaction,
    entry: { readonly id: string; readonly rowVersion: number },
    set: Partial<Omit<NewManHours, 'id' | 'rowVersion'>>,
  ): Promise<boolean> {
    const rows = await tx
      .update(manHours)
      .set({ ...set, rowVersion: entry.rowVersion + 1 })
      .where(and(eq(manHours.id, entry.id), eq(manHours.rowVersion, entry.rowVersion)))
      .returning({ id: manHours.id });
    return rows.length === 1;
  }

  /** Each injured person of an incident in the days, by employer. */
  async cases(tx: TenantTransaction, projectId: string, days: Days): Promise<CountedCase[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        injuryClass: incidentCases.injuryClass,
        open,
      })
      .from(incidentCases)
      .innerJoin(incidents, eq(incidents.id, incidentCases.incidentId))
      .innerJoin(participants, eq(participants.id, incidentCases.employerParticipantId))
      .where(within(projectId, days));
    return rows.flatMap((row) =>
      row.injuryClass === null ? [] : [{ ...row, injuryClass: row.injuryClass }],
    );
  }

  /** Near misses, by the company that reported them. */
  nearMisses(tx: TenantTransaction, projectId: string, days: Days): Promise<CountedNearMiss[]> {
    return tx
      .select({ organisationId: incidents.ownerOrgId, open })
      .from(incidents)
      .where(and(within(projectId, days), eq(incidents.class, 'near_miss')));
  }

  /** The Dubai day of the latest incident with lost time or a death, up to `upTo`. */
  async lastLostTime(
    tx: TenantTransaction,
    projectId: string,
    upTo: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ on: max(occurredOn) })
      .from(incidentCases)
      .innerJoin(incidents, eq(incidents.id, incidentCases.incidentId))
      .where(
        and(
          within(projectId, { first: '0001-01-01', last: upTo }),
          inArray(incidentCases.injuryClass, ['lost_time', 'fatality']),
        ),
      );
    return row?.on ?? null;
  }
}
