/**
 * The report formats as data (design `progress-report-formats.md` §2). A new format is an entry
 * here, never a branch in code. A changed layout is a new version beside the old one, which stays
 * for the reports sealed under it.
 */
import type {
  MissingField,
  ProgressReport,
  ProgressSnapshot,
  ReportField,
  VERIFICATION_STATUSES,
} from '@pm/contracts';

export interface ReportProfile {
  readonly key: ProgressReport['profileKey'];
  readonly version: number;
  readonly verificationStatus: (typeof VERIFICATION_STATUSES)[number];
  /** In the order they are laid out. */
  readonly fields: readonly ReportField[];
  readonly requiredFields: readonly ReportField[];
}

const IDENTIFICATION: readonly ReportField[] = [
  'project.name',
  'project.code',
  'project.parties',
  'project.licence_numbers',
  'report.number',
  'report.period',
  'report.data_date',
  'report.snapshot_hash',
];
const PROGRESS: readonly ReportField[] = [
  'summary.overall',
  'summary.planned',
  'packages',
  'series',
  'milestones',
];
const SITE: readonly ReportField[] = ['daily_report', 'delays', 'photos', 'inspections'];
const ALWAYS_REQUIRED: readonly ReportField[] = [
  'project.name',
  'report.number',
  'report.period',
  'summary.overall',
  'packages',
];

// Circular 11-6-1 of 2021 names the duty, not the form: the fields are the usual identification.
const DUBAI_1: ReportProfile = {
  key: 'dxb.dm.periodic_inspection',
  version: 1,
  verificationStatus: 'template_pending',
  fields: [
    ...IDENTIFICATION,
    'project.plot_number',
    'project.area',
    'project.permit_reference',
    'project.registration_reference',
    ...PROGRESS,
    ...SITE,
  ],
  requiredFields: ALWAYS_REQUIRED,
};

const PROFILES: readonly ReportProfile[] = [
  {
    key: 'generic.developer_monthly',
    version: 1,
    verificationStatus: 'template_pending',
    fields: [...IDENTIFICATION, ...PROGRESS, ...SITE],
    requiredFields: ALWAYS_REQUIRED,
  },
  DUBAI_1,
  {
    // Since a project can hold them (M04-9a). Reports sealed under version 1 keep its rules.
    ...DUBAI_1,
    version: 2,
    requiredFields: [...ALWAYS_REQUIRED, 'project.plot_number', 'project.permit_reference'],
  },
];

/** The newest version of a profile, or the one a report was sealed under. */
export function profileOf(key: ReportProfile['key'], version?: number): ReportProfile {
  const found = PROFILES.filter(
    (one) => one.key === key && (version === undefined || one.version === version),
  ).at(-1);
  if (found === undefined) {
    throw new Error(`No report profile ${key} v${String(version)} is held.`);
  }
  return found;
}

type Reference = 'plotNumber' | 'area' | 'permitReference' | 'registrationReference';

const referenceHeld =
  (reference: Reference) =>
  ({ sections }: ProgressSnapshot): boolean =>
    (sections.identity?.project[reference] ?? null) !== null;

/** Whether the sealed snapshot holds a value. A field added to the union has to be answered here. */
const HELD: Readonly<Record<ReportField, (snapshot: ProgressSnapshot) => boolean>> = {
  'project.name': ({ sections }) => sections.identity !== undefined,
  'project.code': ({ sections }) => (sections.identity?.project.code ?? null) !== null,
  'project.parties': ({ sections }) => (sections.identity?.parties.length ?? 0) > 0,
  'project.licence_numbers': ({ sections }) => {
    const parties = sections.identity?.parties ?? [];
    return parties.length > 0 && parties.every((party) => party.tradeLicenceNo !== null);
  },
  'project.plot_number': referenceHeld('plotNumber'),
  'project.area': referenceHeld('area'),
  'project.permit_reference': referenceHeld('permitReference'),
  'project.registration_reference': referenceHeld('registrationReference'),
  // Written with the report itself.
  'report.number': () => true,
  'report.period': () => true,
  'report.data_date': () => true,
  'report.snapshot_hash': () => true,
  'summary.overall': (snapshot) => (rootOf(snapshot)?.certifiedBp ?? null) !== null,
  'summary.planned': (snapshot) => (rootOf(snapshot)?.plannedBp ?? null) !== null,
  packages: (snapshot) => {
    const root = rootOf(snapshot);
    return snapshot.nodes.some((node) => node.parentId === root?.wbsNodeId);
  },
  series: ({ points }) => points.length > 0,
  milestones: ({ sections }) => sections.milestones.length > 0,
  // Not sealed yet: printed as "not in this report", never as nothing having happened.
  daily_report: () => false,
  delays: () => false,
  photos: () => false,
  inspections: () => false,
};

const rootOf = (snapshot: ProgressSnapshot) =>
  snapshot.nodes.find((node) => node.parentId === null);

export function missingFields(profile: ReportProfile, snapshot: ProgressSnapshot): MissingField[] {
  return profile.fields
    .filter((field) => !HELD[field](snapshot))
    .map((field) => ({ field, required: profile.requiredFields.includes(field) }));
}
