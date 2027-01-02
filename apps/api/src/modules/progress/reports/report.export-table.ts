/**
 * A frozen report as sheets (M04-8b). Everything comes from the sealed snapshot. The two banners
 * are part of this writer and not of a profile, so that no format can leave them out.
 */
import type { ExportLocale, ProgressReportDetail } from '@pm/contracts';
import type { ExportTable } from '../../exports/index.js';
import { EXPORT_TEXTS } from './report.export-texts.js';

const NOT_CERTIFIED = 'Not certified · غير معتمد';
const NOT_VERIFIED = 'Format not officially verified · الصيغة غير متحقق منها رسمياً';

type Text = (typeof EXPORT_TEXTS)[ExportLocale];
type Snapshot = ProgressReportDetail['snapshot'];

const named = (locale: ExportLocale, nameEn: string, nameAr: string | null): string =>
  locale === 'ar' ? (nameAr ?? nameEn) : nameEn;

type SealedProject = NonNullable<Snapshot['sections']['identity']>['project'];

/** What is written is printed; what is not stands in the list of what the profile cannot fill. */
function referenceNotes(project: SealedProject, text: Text): string[] {
  const held = [
    ['project.plot_number', project.plotNumber],
    ['project.area', project.area],
    ['project.permit_reference', project.permitReference],
    ['project.registration_reference', project.registrationReference],
  ] as const;
  return held.flatMap(([field, value]) =>
    value === null || value === undefined ? [] : [`${text.fields[field]}: ${value}`],
  );
}

function identityNotes({ sections }: Snapshot, locale: ExportLocale, text: Text): string[] {
  const { identity } = sections;
  if (identity === undefined) return [text.noIdentity];
  const { name, code } = identity.project;
  return [
    `${text.project}: ${code === null ? name : `${name} (${code})`}`,
    ...referenceNotes(identity.project, text),
    ...identity.parties.map((party) => {
      const licence = party.tradeLicenceNo ?? text.notHeld;
      const company = named(locale, party.nameEn, party.nameAr);
      return `${text.parties[party.partyType] ?? party.partyType}: ${company}, ${text.licence} ${licence}`;
    }),
  ];
}

function notesOf(report: ProgressReportDetail, locale: ExportLocale, text: Text): string[] {
  const { snapshot, missingFields } = report;
  const missing = missingFields.map(({ field }) => text.fields[field]).join(text.comma);
  return [
    NOT_CERTIFIED,
    ...(report.verificationStatus === 'template_pending' ? [NOT_VERIFIED] : []),
    `${text.number}: ${report.number}`,
    `${text.period}: ${report.periodStart} / ${report.periodEnd}`,
    `${text.dataDate}: ${snapshot.dataDate}`,
    `${text.hash}: ${report.snapshotHash}`,
    ...identityNotes(snapshot, locale, text),
    ...(missing === '' ? [] : [`${text.missing}: ${missing}`]),
    ...(snapshot.sections.certifiedAfterDataDate.length === 0 ? [] : [text.certifiedLater]),
  ];
}

function packagesSheet(
  report: ProgressReportDetail,
  locale: ExportLocale,
  text: Text,
): ExportTable {
  const { nodes, sections } = report.snapshot;
  const late = new Set(sections.certifiedAfterDataDate);
  return {
    title: text.title,
    notes: notesOf(report, locale, text),
    columns: [
      { header: text.code, kind: 'token' },
      { header: text.workPackage, kind: 'text' },
      { header: text.weight, kind: 'percent' },
      { header: text.planned, kind: 'percent' },
      { header: text.claimed, kind: 'percent' },
      { header: text.certified, kind: 'percent' },
      { header: text.note, kind: 'text' },
    ],
    // A share that is not known stays empty: a zero would be a figure.
    rows: nodes
      .toSorted((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }))
      .map((node) => [
        node.path,
        named(locale, node.nameEn, node.nameAr),
        node.weightBp,
        node.plannedBp,
        node.claimedBp,
        node.certifiedBp,
        late.has(node.wbsNodeId) ? text.lateNote : null,
      ]),
  };
}

function curveSheet({ snapshot }: ProgressReportDetail, text: Text): ExportTable {
  const pathOf = new Map(snapshot.nodes.map((node) => [node.wbsNodeId, node.path]));
  return {
    title: text.curve,
    columns: [
      { header: text.code, kind: 'token' },
      { header: text.weekEnding, kind: 'date' },
      { header: text.planned, kind: 'percent' },
      { header: text.claimed, kind: 'percent' },
      { header: text.certified, kind: 'percent' },
    ],
    rows: snapshot.points
      .map((point) => ({ ...point, path: pathOf.get(point.scopeNodeId) ?? '' }))
      .toSorted((a, b) => a.path.localeCompare(b.path) || a.weekEnding.localeCompare(b.weekEnding))
      .map((point) => [
        point.path,
        point.weekEnding,
        point.plannedBp,
        point.claimedBp,
        point.certifiedBp,
      ]),
  };
}

function milestonesSheet(
  { snapshot }: ProgressReportDetail,
  locale: ExportLocale,
  text: Text,
): ExportTable {
  return {
    title: text.milestones,
    columns: [
      { header: text.code, kind: 'token' },
      { header: text.milestone, kind: 'text' },
      { header: text.plannedDate, kind: 'date' },
      { header: text.forecastDate, kind: 'date' },
      { header: text.certifiedDate, kind: 'date' },
      { header: text.state, kind: 'text' },
    ],
    rows: snapshot.sections.milestones.map((one) => [
      one.code,
      named(locale, one.nameEn, one.nameAr),
      one.plannedDate,
      one.forecastDate,
      one.certifiedDate,
      text.states[one.status],
    ]),
  };
}

export function progressReportTable(
  report: ProgressReportDetail,
  locale: ExportLocale,
): ExportTable {
  const text = EXPORT_TEXTS[locale];
  return {
    ...packagesSheet(report, locale, text),
    more: [curveSheet(report, text), milestonesSheet(report, locale, text)],
  };
}
