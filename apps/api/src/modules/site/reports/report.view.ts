import type { Dsr, DsrSummary } from '@pm/contracts';
import type { DsrBlockerLink, DsrHindrance, DsrNote, DsrVisitor } from '@pm/contracts';
import type { ListedReport, ReportFamily, ReportRow } from './report.repository.js';
import type { BlockerLinkRow, HindranceRow, NoteRow, VisitorRow } from './report.repository.js';

const toNote = (row: NoteRow): DsrNote => ({
  id: row.id,
  clientId: row.clientId,
  kind: row.kind as DsrNote['kind'],
  text: row.text,
  lang: row.lang as DsrNote['lang'],
  locationId: row.locationId,
  rowVersion: row.rowVersion,
});

const toVisitor = (row: VisitorRow): DsrVisitor => ({
  id: row.id,
  clientId: row.clientId,
  visitorOrganisation: row.visitorOrganisation,
  visitorOrgId: row.visitorOrgId,
  partyClass: row.partyClass as DsrVisitor['partyClass'],
  headcount: row.headcount,
  purpose: row.purpose,
  timeIn: row.timeIn.toISOString(),
  timeOut: row.timeOut?.toISOString() ?? null,
  lang: row.lang as DsrVisitor['lang'],
  rowVersion: row.rowVersion,
});

const toBlockerLink =
  (seen: ReadonlySet<string>) =>
  (row: BlockerLinkRow): DsrBlockerLink => ({
    id: row.id,
    clientId: row.clientId,
    blockerId: seen.has(row.blockerId) ? row.blockerId : null,
    role: row.role as DsrBlockerLink['role'],
    hoursLost: row.hoursLost,
    crewIdleCount: row.crewIdleCount,
    note: row.note,
    lang: row.lang as DsrBlockerLink['lang'],
    rowVersion: row.rowVersion,
  });

const toHindrance = (row: HindranceRow): DsrHindrance => ({
  id: row.id,
  clientId: row.clientId,
  category: row.category as DsrHindrance['category'],
  description: row.description,
  lang: row.lang as DsrHindrance['lang'],
  startAt: row.startAt.toISOString(),
  endAt: row.endAt?.toISOString() ?? null,
  hoursLost: row.hoursLost,
  crewIdleCount: row.crewIdleCount,
  causeClass: row.causeClass as DsrHindrance['causeClass'],
  neutralCause: row.neutralCause as DsrHindrance['neutralCause'],
  causeAuthorityKind: row.causeAuthorityKind as DsrHindrance['causeAuthorityKind'],
  weatherEvent: row.weatherEvent as DsrHindrance['weatherEvent'],
  locationId: row.locationId,
  tradeCodes: row.tradeCodes,
  rowVersion: row.rowVersion,
});

type EquipmentLine = Dsr['sections'][number]['equipmentLines'][number];

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;
/** `time` comes back with seconds; the contract speaks in hours and minutes. */
const hours = (value: string | null): string | null => value?.slice(0, 5) ?? null;

export const toSummary = (report: ReportRow): DsrSummary => ({
  id: report.id,
  ref: report.ref,
  organisationId: report.ownerOrgId,
  reportDate: report.reportDate,
  locationId: report.locationId,
  status: report.status as DsrSummary['status'],
  siteStatus: report.siteStatus as DsrSummary['siteStatus'],
  lateEntry: report.lateEntry,
  submissionNo: report.submissionNo,
  submittedAt: iso(report.submittedAt),
  countersignedAt: iso(report.countersignedAt),
  rowVersion: report.rowVersion,
});

export const toSummaries = (rows: readonly ListedReport[]): DsrSummary[] =>
  rows.map((row) => toSummary(row.report));

/**
 * The report as `viewerOrgId` reads it. `typedManpower` is the compiler's input and goes back to
 * that company only: once sent, the numbers that count are in `manpower`, whoever reads.
 */
export function toDsr(family: ReportFamily, viewerOrgId: string): Dsr {
  const { report, weather, sections, workLines, equipmentLines, hindrances, notes, visitors } =
    family;
  const { evidence, manpower, amendments, blockerLinks, seenBlockers } = family;
  return {
    ...toSummary(report),
    stopReason: report.stopReason,
    workingHoursStart: hours(report.workingHoursStart),
    workingHoursEnd: hours(report.workingHoursEnd),
    summaryText: report.summaryText,
    lang: report.lang as Dsr['lang'],
    lateReason: report.lateReason,
    lockDueAt: iso(report.lockDueAt),
    lockedAt: iso(report.lockedAt),
    lockedHash: report.lockedHash,
    openStep: null,
    amendments: amendments.map((one) => ({
      id: one.id,
      number: one.number,
      sectionId: one.sectionId,
      reason: one.reason,
      lang: one.lang as 'en',
      changes: one.changes,
      amendedAt: one.createdAt.toISOString(),
    })),
    weather:
      weather === null
        ? null
        : {
            basis: weather.basis as 'manual',
            minTempC: weather.minTempC,
            maxTempC: weather.maxTempC,
            maxHumidityPct: weather.maxHumidityPct,
            maxWindKmh: weather.maxWindKmh,
            rainMm: weather.rainMm,
            events: weather.events as NonNullable<Dsr['weather']>['events'],
            observationCount: weather.observationCount,
            stationId: weather.stationId,
            distanceToSiteM: weather.distanceToSiteM,
            overrideReason: weather.overrideReason,
            capturedAt: weather.capturedAt.toISOString(),
          },
    sections: sections.map((stored) => {
      // What a company wrote and the report goes without is read by that company only.
      const kept = stored.status === 'not_reporting' && stored.ownerOrgId !== viewerOrgId;
      const section = kept ? { ...stored, summaryText: null, noActivity: false } : stored;
      return {
        id: section.id,
        organisationId: section.ownerOrgId,
        isCompilerSection: section.isCompilerSection,
        status: section.status as Dsr['sections'][number]['status'],
        noActivity: section.noActivity,
        notReporting:
          section.notReportingReason === null || section.notReportingBy === null
            ? null
            : { reason: section.notReportingReason, markedBy: section.notReportingBy },
        summaryText: section.summaryText,
        lang: section.lang as 'en',
        submittedAt: iso(section.submittedAt),
        rowVersion: section.rowVersion,
        workLines: workLines
          .filter((line) => !kept && line.sectionId === section.id)
          .map((line) => ({
            id: line.id,
            clientId: line.clientId,
            wbsNodeId: line.wbsNodeId,
            workTypeText: line.workTypeText,
            locationId: line.locationId,
            disciplineCode: line.disciplineCode,
            description: line.description,
            lang: line.lang as 'en',
            quantityDone: line.quantityDone,
            uom: line.uom,
            rowVersion: line.rowVersion,
          })),
        equipmentLines: equipmentLines
          .filter((line) => !kept && line.sectionId === section.id)
          .map((line) => ({
            id: line.id,
            clientId: line.clientId,
            plantCategory: line.plantCategory as EquipmentLine['plantCategory'],
            quantity: line.quantity,
            status: line.status as EquipmentLine['status'],
            hoursWorking: line.hoursWorking,
            hoursIdle: line.hoursIdle,
            hoursBreakdown: line.hoursBreakdown,
            rowVersion: line.rowVersion,
          })),
        hindrances: hindrances
          .filter((one) => !kept && one.sectionId === section.id)
          .map(toHindrance),
        notes: notes.filter((one) => !kept && one.sectionId === section.id).map(toNote),
        visitors: visitors.filter((one) => !kept && one.sectionId === section.id).map(toVisitor),
        blockerLinks: blockerLinks
          .filter((one) => !kept && one.sectionId === section.id)
          .map(toBlockerLink(seenBlockers)),
        evidence: evidence
          .filter((item) => !kept && item.sectionId === section.id)
          .map((item) => ({
            id: item.id,
            attachmentId: item.attachmentId,
            workLineId: item.workLineId,
            capturedAtDevice: iso(item.capturedAtDevice),
            queuedOffline: item.queuedOffline,
            createdAt: item.createdAt.toISOString(),
          })),
      };
    }),
    manpower: manpower.map((line) => ({
      organisationId: line.organisationId,
      tradeCode: line.tradeCode,
      headcount: line.headcount,
    })),
    manpowerSource: report.manpowerSource as Dsr['manpowerSource'],
    manpowerCountedAt: iso(report.manpowerCountedAt),
    manpowerIncomplete: report.manpowerIncomplete,
    typedManpower: report.ownerOrgId === viewerOrgId ? report.typedManpower : [],
  };
}
