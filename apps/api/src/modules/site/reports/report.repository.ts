import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { DayReport } from './report.compliance.js';
import type { CursorList } from '../../../platform/http/cursor/signed-cursor.js';
import { z } from 'zod';
import {
  dailySiteReports,
  dsrAmendments,
  dsrEvidence,
  dsrManpowerLines,
  dsrSections,
  dsrWeatherSummaries,
  dsrWorkLines,
  dsrEquipmentLines,
  dsrHindrances,
  dsrNotes,
  dsrVisitors,
  dsrBlockerLinks,
  locationNodes,
  participants,
  projects,
  wbsNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ProjectReadOnlyError } from '../site.errors.js';

import type {
  BlockerReader,
  BlockerVisibility,
} from '../../../platform/blocker-visibility/blocker-visibility.js';

export type ReportRow = typeof dailySiteReports.$inferSelect;
export type SectionRow = typeof dsrSections.$inferSelect;
export type WorkLineRow = typeof dsrWorkLines.$inferSelect;
export type EquipmentLineRow = typeof dsrEquipmentLines.$inferSelect;
export type HindranceRow = typeof dsrHindrances.$inferSelect;
export type NoteRow = typeof dsrNotes.$inferSelect;
export type VisitorRow = typeof dsrVisitors.$inferSelect;
export type BlockerLinkRow = typeof dsrBlockerLinks.$inferSelect;
export type EvidenceRow = typeof dsrEvidence.$inferSelect;
export type WeatherSummaryRow = typeof dsrWeatherSummaries.$inferSelect;
export type ManpowerRow = typeof dsrManpowerLines.$inferSelect;
export type NewWeatherSummary = Omit<typeof dsrWeatherSummaries.$inferInsert, 'id' | 'capturedAt'>;

export interface ListedReport {
  readonly report: ReportRow;
  readonly locationPath: string | null;
  /** The reading company writes a section of it. */
  readonly ownSection: boolean;
}

export type AmendmentRow = typeof dsrAmendments.$inferSelect;

export interface ReportFamily extends ListedReport {
  readonly weather: WeatherSummaryRow | null;
  readonly sections: readonly SectionRow[];
  readonly workLines: readonly WorkLineRow[];
  readonly equipmentLines: readonly EquipmentLineRow[];
  readonly hindrances: readonly HindranceRow[];
  readonly notes: readonly NoteRow[];
  readonly visitors: readonly VisitorRow[];
  readonly blockerLinks: readonly BlockerLinkRow[];
  /** The linked blockers the reader may see. Empty until somebody reads for a person. */
  readonly seenBlockers: ReadonlySet<string>;
  readonly evidence: readonly EvidenceRow[];
  readonly manpower: readonly ManpowerRow[];
  readonly amendments: readonly AmendmentRow[];
}

/**
 * What one company may read of the report family (design 03 section 2.2): every sent report, and a
 * draft only when it compiles it or has a section on it (nobody else reads a draft). Every read
 * takes it, so none can be written without it.
 */
export interface ReportVisibility {
  readonly orgId: string;
}

const visibleTo = ({ orgId }: ReportVisibility): SQL | undefined =>
  or(
    sql`${dailySiteReports.submissionNo} > 0`,
    eq(dailySiteReports.ownerOrgId, orgId),
    sql`exists (select 1 from dsr_sections s where s.report_id = daily_site_reports.id and s.owner_org_id = ${orgId})`,
  );

const withPath = (orgId: string) => ({
  report: dailySiteReports,
  locationPath: locationNodes.path,
  ownSection: sql<boolean>`exists (select 1 from dsr_sections s where s.report_id = daily_site_reports.id and s.owner_org_id = ${orgId})`,
});

/** What a report says about its day: sent, waiting for a correction, or neither. */
export const sentOf = ({ report }: ListedReport): DayReport => ({
  date: report.reportDate,
  sent: report.submissionNo > 0 && report.status !== 'returned',
  returned: report.status === 'returned',
  lateEntry: report.lateEntry,
});

/** Where a page of the list ends: its order is the newest day first, then the reference. */
export interface ReportPosition {
  readonly date: string;
  readonly ref: string;
  readonly id: string;
}

export const REPORT_LIST: CursorList<ReportPosition> = {
  name: 'daily-reports',
  sort: 'report_date-desc.ref.id',
  position: z.strictObject({ date: z.iso.date(), ref: z.string().max(200), id: z.uuid() }),
};

const behind = ({ date, ref, id }: ReportPosition) =>
  or(
    lt(dailySiteReports.reportDate, date),
    and(
      eq(dailySiteReports.reportDate, date),
      or(
        gt(dailySiteReports.ref, ref),
        and(eq(dailySiteReports.ref, ref), gt(dailySiteReports.id, id)),
      ),
    ),
  );

/** The only code that reads the daily report tables. Every method runs inside `withScope`. */
export class ReportRepository {
  constructor(private readonly blockers?: Pick<BlockerVisibility, 'visibleTo'>) {}

  /** The blockers a report links that this reader may see; none where no register is asked. */
  async seenBlockers(
    tx: TenantTransaction,
    reader: BlockerReader,
    links: readonly Pick<BlockerLinkRow, 'blockerId'>[],
  ): Promise<ReadonlySet<string>> {
    const linked = [...new Set(links.map((link) => link.blockerId))];
    return new Set(await this.blockers?.visibleTo(tx, reader, linked));
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    visibility: ReportVisibility,
    { from, to, limit }: { readonly from: string; readonly to: string; readonly limit: number },
    after?: ReportPosition,
  ): Promise<readonly ListedReport[]> {
    return tx
      .select(withPath(visibility.orgId))
      .from(dailySiteReports)
      .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
      .where(
        and(
          eq(dailySiteReports.projectId, projectId),
          gte(dailySiteReports.reportDate, from),
          lte(dailySiteReports.reportDate, to),
          visibleTo(visibility),
          after === undefined ? undefined : behind(after),
        ),
      )
      .orderBy(
        desc(dailySiteReports.reportDate),
        asc(dailySiteReports.ref),
        asc(dailySiteReports.id),
      )
      .limit(limit);
  }

  /** `lock` takes the report's row first: every write to the family goes in that order. */
  async find(
    tx: TenantTransaction,
    projectId: string,
    visibility: ReportVisibility,
    reportId: string,
    { lock = false } = {},
  ): Promise<ListedReport | undefined> {
    if (lock) {
      await tx.execute(sql`select 1 from daily_site_reports where id = ${reportId} for update`);
    }
    const [row] = await tx
      .select(withPath(visibility.orgId))
      .from(dailySiteReports)
      .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
      .where(
        and(
          eq(dailySiteReports.projectId, projectId),
          eq(dailySiteReports.id, reportId),
          visibleTo(visibility),
        ),
      );
    return row;
  }

  /** Of the reports asked for, those the company may read, with what names them to a person. */
  async visibleAmong(
    tx: TenantTransaction,
    projectId: string,
    visibility: ReportVisibility,
    reportIds: readonly string[],
  ): Promise<readonly (ListedReport & { readonly projectName: string })[]> {
    return tx
      .select({ ...withPath(visibility.orgId), projectName: projects.name })
      .from(dailySiteReports)
      .innerJoin(projects, eq(projects.id, dailySiteReports.projectId))
      .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
      .where(
        and(
          eq(dailySiteReports.projectId, projectId),
          inArray(dailySiteReports.id, [...reportIds]),
          visibleTo(visibility),
        ),
      );
  }

  async reportIdOfSection(tx: TenantTransaction, sectionId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ reportId: dsrSections.reportId })
      .from(dsrSections)
      .where(eq(dsrSections.id, sectionId));
    return row?.reportId;
  }

  /** The seat the company acts through; it was already found to take part. */
  async participantId(tx: TenantTransaction, projectId: string, orgId: string): Promise<string> {
    const [row] = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id)
      .limit(1);
    // Suspended: it reads only.
    if (row === undefined) throw new ProjectReadOnlyError();
    return row.id;
  }

  async tradeCodes(tx: TenantTransaction): Promise<ReadonlySet<string>> {
    // The roster owns the table; its codes are the tenant's list of trades.
    const result = await tx.execute<{ code: string }>(
      sql`select code from trade where status = 'active'`,
    );
    return new Set(result.rows.map((row) => row.code));
  }

  async sectionState(
    tx: TenantTransaction,
    sectionId: string,
  ): Promise<{ ownerOrgId: string; status: string } | undefined> {
    const [row] = await tx
      .select({ ownerOrgId: dsrSections.ownerOrgId, status: dsrSections.status })
      .from(dsrSections)
      .where(eq(dsrSections.id, sectionId));
    return row;
  }

  async family(tx: TenantTransaction, found: ListedReport): Promise<ReportFamily> {
    const { id, submissionNo } = found.report;
    const [weather] = await tx
      .select()
      .from(dsrWeatherSummaries)
      .where(eq(dsrWeatherSummaries.reportId, id));
    const sections = await tx
      .select()
      .from(dsrSections)
      .where(eq(dsrSections.reportId, id))
      .orderBy(desc(dsrSections.isCompilerSection), asc(dsrSections.ownerOrgId));
    const ofReport = sql`in (select id from dsr_sections where report_id = ${id})`;
    const workLines = await tx
      .select()
      .from(dsrWorkLines)
      .where(and(sql`${dsrWorkLines.sectionId} ${ofReport}`, isNull(dsrWorkLines.deletedAt)))
      .orderBy(asc(dsrWorkLines.createdAt), asc(dsrWorkLines.id));
    const equipmentLines = await tx
      .select()
      .from(dsrEquipmentLines)
      .where(
        and(sql`${dsrEquipmentLines.sectionId} ${ofReport}`, isNull(dsrEquipmentLines.deletedAt)),
      )
      .orderBy(asc(dsrEquipmentLines.createdAt), asc(dsrEquipmentLines.id));
    const hindrances = await tx
      .select()
      .from(dsrHindrances)
      .where(and(sql`${dsrHindrances.sectionId} ${ofReport}`, isNull(dsrHindrances.deletedAt)))
      .orderBy(asc(dsrHindrances.startAt), asc(dsrHindrances.id));
    const notes = await tx
      .select()
      .from(dsrNotes)
      .where(and(sql`${dsrNotes.sectionId} ${ofReport}`, isNull(dsrNotes.deletedAt)))
      .orderBy(asc(dsrNotes.createdAt), asc(dsrNotes.id));
    const visitors = await tx
      .select()
      .from(dsrVisitors)
      .where(and(sql`${dsrVisitors.sectionId} ${ofReport}`, isNull(dsrVisitors.deletedAt)))
      .orderBy(asc(dsrVisitors.timeIn), asc(dsrVisitors.id));
    const blockerLinks = await tx
      .select()
      .from(dsrBlockerLinks)
      .where(and(sql`${dsrBlockerLinks.sectionId} ${ofReport}`, isNull(dsrBlockerLinks.deletedAt)))
      .orderBy(asc(dsrBlockerLinks.createdAt), asc(dsrBlockerLinks.id));
    const evidence = await tx
      .select()
      .from(dsrEvidence)
      .where(sql`${dsrEvidence.sectionId} ${ofReport}`)
      .orderBy(asc(dsrEvidence.createdAt), asc(dsrEvidence.id));
    const manpower = await tx
      .select()
      .from(dsrManpowerLines)
      .where(
        and(eq(dsrManpowerLines.reportId, id), eq(dsrManpowerLines.submissionNo, submissionNo)),
      )
      .orderBy(asc(dsrManpowerLines.organisationId), asc(dsrManpowerLines.tradeCode));
    const amendments = await tx
      .select()
      .from(dsrAmendments)
      .where(eq(dsrAmendments.reportId, id))
      .orderBy(asc(dsrAmendments.number));
    const parts = {
      sections,
      workLines,
      equipmentLines,
      hindrances,
      notes,
      visitors,
      blockerLinks,
      seenBlockers: new Set<string>(),
      evidence,
      manpower,
      amendments,
    };
    return { ...found, weather: weather ?? null, ...parts };
  }

  async insertAmendment(
    tx: TenantTransaction,
    values: typeof dsrAmendments.$inferInsert,
  ): Promise<void> {
    await tx.insert(dsrAmendments).values(values);
  }

  /** Serialises the reports one company opens for one day, so none covers another's place. */
  async lockDay(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    date: string,
  ): Promise<void> {
    const key = `daily-report:${projectId}:${organisationId}:${date}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  }

  /** The company's reports of a day, with their places: all its own, so no visibility applies. */
  /** The sent reports of these companies in a period, and the reader's own whatever their state. */
  async ofPeriod(
    tx: TenantTransaction,
    projectId: string,
    readerOrgId: string,
    { from, to }: { readonly from: string; readonly to: string },
    ownerOrgIds: readonly string[],
  ): Promise<readonly ListedReport[]> {
    if (ownerOrgIds.length === 0) return [];
    return tx
      .select(withPath(readerOrgId))
      .from(dailySiteReports)
      .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
      .where(
        and(
          eq(dailySiteReports.projectId, projectId),
          inArray(dailySiteReports.ownerOrgId, [...ownerOrgIds]),
          gte(dailySiteReports.reportDate, from),
          lte(dailySiteReports.reportDate, to),
          visibleTo({ orgId: readerOrgId }),
        ),
      );
  }

  async ofCompanyDay(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    date: string,
  ): Promise<readonly ListedReport[]> {
    return tx
      .select(withPath(organisationId))
      .from(dailySiteReports)
      .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
      .where(
        and(
          eq(dailySiteReports.projectId, projectId),
          eq(dailySiteReports.ownerOrgId, organisationId),
          eq(dailySiteReports.reportDate, date),
        ),
      );
  }

  async projectCode(tx: TenantTransaction, projectId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ code: projects.code })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row?.code ?? undefined;
  }

  /** A live place of the project. */
  async location(
    tx: TenantTransaction,
    projectId: string,
    locationId: string,
  ): Promise<{ readonly path: string; readonly code: string } | undefined> {
    const [row] = await tx
      .select({ path: locationNodes.path, code: locationNodes.code })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, locationId),
          isNull(locationNodes.deletedAt),
        ),
      );
    return row;
  }

  /** The paths of several places at once, by id. A place that was removed is left out. */
  async locationPaths(
    tx: TenantTransaction,
    projectId: string,
    locationIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await tx
      .select({ id: locationNodes.id, path: locationNodes.path })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          inArray(locationNodes.id, [...locationIds]),
          isNull(locationNodes.deletedAt),
        ),
      );
    return new Map(rows.map((row) => [row.id, row.path]));
  }

  async isActivity(tx: TenantTransaction, projectId: string, nodeId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: wbsNodes.id })
      .from(wbsNodes)
      .where(
        and(
          eq(wbsNodes.projectId, projectId),
          eq(wbsNodes.id, nodeId),
          eq(wbsNodes.nodeType, 'activity'),
          isNull(wbsNodes.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  async insertReport(
    tx: TenantTransaction,
    values: typeof dailySiteReports.$inferInsert,
  ): Promise<ReportRow> {
    const [row] = await tx.insert(dailySiteReports).values(values).returning();
    if (row === undefined) throw new Error('The report was not stored.');
    return row;
  }

  async updateReport(
    tx: TenantTransaction,
    reportId: string,
    values: Partial<typeof dailySiteReports.$inferInsert>,
  ): Promise<ReportRow> {
    const [row] = await tx
      .update(dailySiteReports)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dailySiteReports.id, reportId))
      .returning();
    if (row === undefined) throw new Error('The report update changed no row.');
    return row;
  }

  /** `false`: the company had its section already. */
  async insertSection(
    tx: TenantTransaction,
    values: typeof dsrSections.$inferInsert,
  ): Promise<boolean> {
    const rows = await tx
      .insert(dsrSections)
      .values(values)
      .onConflictDoNothing({
        target: [dsrSections.tenantId, dsrSections.reportId, dsrSections.ownerOrgId],
      })
      .returning({ id: dsrSections.id });
    return rows.length > 0;
  }

  async updateSection(
    tx: TenantTransaction,
    sectionId: string,
    values: Partial<typeof dsrSections.$inferInsert>,
  ): Promise<void> {
    const rows = await tx
      .update(dsrSections)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrSections.id, sectionId))
      .returning({ id: dsrSections.id });
    if (rows.length !== 1) throw new Error('The section update changed no row.');
  }

  async insertWorkLine(
    tx: TenantTransaction,
    values: typeof dsrWorkLines.$inferInsert,
  ): Promise<void> {
    await tx.insert(dsrWorkLines).values(values);
  }

  async workLineByClientId(
    tx: TenantTransaction,
    sectionId: string,
    clientId: string,
  ): Promise<WorkLineRow | undefined> {
    const [row] = await tx
      .select()
      .from(dsrWorkLines)
      .where(and(eq(dsrWorkLines.sectionId, sectionId), eq(dsrWorkLines.clientId, clientId)));
    return row;
  }

  async updateWorkLine(
    tx: TenantTransaction,
    lineId: string,
    values: Partial<typeof dsrWorkLines.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(dsrWorkLines)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrWorkLines.id, lineId));
  }

  async insertEquipmentLine(
    tx: TenantTransaction,
    values: typeof dsrEquipmentLines.$inferInsert,
  ): Promise<void> {
    await tx.insert(dsrEquipmentLines).values(values);
  }

  async equipmentLineByClientId(
    tx: TenantTransaction,
    sectionId: string,
    clientId: string,
  ): Promise<EquipmentLineRow | undefined> {
    const [row] = await tx
      .select()
      .from(dsrEquipmentLines)
      .where(
        and(eq(dsrEquipmentLines.sectionId, sectionId), eq(dsrEquipmentLines.clientId, clientId)),
      );
    return row;
  }

  async updateEquipmentLine(
    tx: TenantTransaction,
    lineId: string,
    values: Partial<typeof dsrEquipmentLines.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(dsrEquipmentLines)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrEquipmentLines.id, lineId));
  }

  async insertHindrance(
    tx: TenantTransaction,
    values: typeof dsrHindrances.$inferInsert,
  ): Promise<void> {
    await tx.insert(dsrHindrances).values(values);
  }

  async hindranceByClientId(
    tx: TenantTransaction,
    sectionId: string,
    clientId: string,
  ): Promise<HindranceRow | undefined> {
    const [row] = await tx
      .select()
      .from(dsrHindrances)
      .where(and(eq(dsrHindrances.sectionId, sectionId), eq(dsrHindrances.clientId, clientId)));
    return row;
  }

  async updateHindrance(
    tx: TenantTransaction,
    hindranceId: string,
    values: Partial<typeof dsrHindrances.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(dsrHindrances)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrHindrances.id, hindranceId));
  }

  async insertNote(tx: TenantTransaction, values: typeof dsrNotes.$inferInsert): Promise<void> {
    await tx.insert(dsrNotes).values(values);
  }

  async noteByClientId(
    tx: TenantTransaction,
    sectionId: string,
    clientId: string,
  ): Promise<NoteRow | undefined> {
    const [row] = await tx
      .select()
      .from(dsrNotes)
      .where(and(eq(dsrNotes.sectionId, sectionId), eq(dsrNotes.clientId, clientId)));
    return row;
  }

  async updateNote(
    tx: TenantTransaction,
    noteId: string,
    values: Partial<typeof dsrNotes.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(dsrNotes)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrNotes.id, noteId));
  }

  async insertVisitor(
    tx: TenantTransaction,
    values: typeof dsrVisitors.$inferInsert,
  ): Promise<void> {
    await tx.insert(dsrVisitors).values(values);
  }

  async visitorByClientId(
    tx: TenantTransaction,
    sectionId: string,
    clientId: string,
  ): Promise<VisitorRow | undefined> {
    const [row] = await tx
      .select()
      .from(dsrVisitors)
      .where(and(eq(dsrVisitors.sectionId, sectionId), eq(dsrVisitors.clientId, clientId)));
    return row;
  }

  async updateVisitor(
    tx: TenantTransaction,
    visitorId: string,
    values: Partial<typeof dsrVisitors.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(dsrVisitors)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrVisitors.id, visitorId));
  }

  async insertBlockerLink(
    tx: TenantTransaction,
    values: typeof dsrBlockerLinks.$inferInsert,
  ): Promise<void> {
    await tx.insert(dsrBlockerLinks).values(values);
  }

  async blockerLinkByClientId(
    tx: TenantTransaction,
    sectionId: string,
    clientId: string,
  ): Promise<BlockerLinkRow | undefined> {
    const [row] = await tx
      .select()
      .from(dsrBlockerLinks)
      .where(and(eq(dsrBlockerLinks.sectionId, sectionId), eq(dsrBlockerLinks.clientId, clientId)));
    return row;
  }

  async updateBlockerLink(
    tx: TenantTransaction,
    linkId: string,
    values: Partial<typeof dsrBlockerLinks.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(dsrBlockerLinks)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(dsrBlockerLinks.id, linkId));
  }

  /** `false`: the file was named already. */
  async insertEvidence(
    tx: TenantTransaction,
    values: typeof dsrEvidence.$inferInsert,
  ): Promise<boolean> {
    const rows = await tx
      .insert(dsrEvidence)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: dsrEvidence.id });
    return rows.length > 0;
  }

  /** The newest reading of the day wins whole: a measure it lacks is emptied, never kept. */
  async putWeather(tx: TenantTransaction, values: NewWeatherSummary): Promise<void> {
    // pm_app may rewrite what was measured, never which report it belongs to.
    const { tenantId: _tenant, projectId: _project, reportId: _report, ...measured } = values;
    const unmeasured = {
      minTempC: null,
      maxTempC: null,
      maxHumidityPct: null,
      maxWindKmh: null,
      rainMm: null,
      observationCount: 0,
      stationId: null,
      distanceToSiteM: null,
      overrideReason: null,
    };
    await tx
      .insert(dsrWeatherSummaries)
      .values(values)
      .onConflictDoUpdate({
        target: [dsrWeatherSummaries.tenantId, dsrWeatherSummaries.reportId],
        set: { ...unmeasured, ...measured, capturedAt: sql`now()` },
      });
  }

  async insertManpower(
    tx: TenantTransaction,
    values: (typeof dsrManpowerLines.$inferInsert)[],
  ): Promise<void> {
    if (values.length > 0) await tx.insert(dsrManpowerLines).values(values);
  }

  /** The station's readings of one site day, within the project's distance, summed up. */
  async readingsOfDay(
    tx: TenantTransaction,
    projectId: string,
    date: string,
    maxDistanceM: number,
  ): Promise<DayReadings | undefined> {
    const result = await tx.execute<Record<keyof DayReadings, unknown>>(sql`
      select min(temperature_c) as "minTempC", max(temperature_c) as "maxTempC",
             max(humidity_pct) as "maxHumidityPct", max(wind_speed_kmh) as "maxWindKmh",
             sum(rain_mm) as "rainMm", count(*)::int as "observationCount",
             min(station_id) as "stationId", min(distance_to_site_m) as "distanceToSiteM",
             (select coalesce(array_agg(distinct e), '{}') from weather_observations x,
                     unnest(x.events) e
               where x.project_id = ${projectId} and x.distance_to_site_m <= ${maxDistanceM}
                 and (x.observed_at at time zone x.time_zone)::date = ${date}::date) as "events"
        from weather_observations w
       where w.project_id = ${projectId} and w.distance_to_site_m <= ${maxDistanceM}
         and (w.observed_at at time zone w.time_zone)::date = ${date}::date
         and not exists (select 1 from weather_observations later
              where later.project_id = w.project_id and later.source = w.source
                and later.station_id = w.station_id and later.observed_at = w.observed_at
                and later.revision > w.revision)`);
    const row = result.rows[0];
    if (row === undefined || Number(row.observationCount) === 0) return undefined;
    const number = (value: unknown) => (value === null ? null : Number(value));
    return {
      minTempC: number(row.minTempC),
      maxTempC: number(row.maxTempC),
      maxHumidityPct: number(row.maxHumidityPct),
      maxWindKmh: number(row.maxWindKmh),
      rainMm: number(row.rainMm),
      observationCount: Number(row.observationCount),
      stationId: String(row.stationId),
      distanceToSiteM: Number(row.distanceToSiteM),
      events: row.events as string[],
    };
  }
}

export interface DayReadings {
  readonly minTempC: number | null;
  readonly maxTempC: number | null;
  readonly maxHumidityPct: number | null;
  readonly maxWindKmh: number | null;
  readonly rainMm: number | null;
  readonly observationCount: number;
  readonly stationId: string;
  readonly distanceToSiteM: number;
  readonly events: string[];
}
