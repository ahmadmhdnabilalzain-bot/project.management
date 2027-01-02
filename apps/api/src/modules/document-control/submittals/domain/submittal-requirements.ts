/** What each kind needs before it can be submitted (spec 02 R-24, design 02 §2.5.1). */
import { SUBMITTAL_KINDS, type SubmittalFileRole, type SubmittalKind } from '@pm/contracts';

export { SUBMITTAL_KINDS, type SubmittalKind };

export interface SubmittalContent {
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly disciplineCode: string | null;
  readonly wbsNodeId: string | null;
  readonly specSection: string | null;
  readonly countryOfOrigin: string | null;
  readonly sampleDescription: string | null;
  readonly proposedAs: string | null;
  readonly companyName: string | null;
  readonly tradeLicenceNo: string | null;
  readonly approvedActivities: string | null;
  readonly drawingRef: string | null;
  readonly activityNodeId: string | null;
  /** The roles of the files that are uploaded and scanned. */
  readonly fileRoles: readonly SubmittalFileRole[];
}

/** The roles a file of each kind may have (design 02 §2.5.1). */
export const FILE_ROLES_OF_KIND: Readonly<Record<SubmittalKind, readonly SubmittalFileRole[]>> = {
  mas: ['datasheet', 'compliance_statement', 'test_report', 'sample_photo', 'supporting'],
  shop_drawing: ['primary', 'compliance_statement', 'supporting'],
  method_statement: ['primary', 'hazard_summary', 'compliance_statement', 'supporting'],
  rams: ['primary', 'hazard_summary', 'compliance_statement', 'supporting'],
  drawing: ['primary', 'supporting'],
  specification: ['primary', 'compliance_statement', 'supporting'],
  material_sample: ['sample_submitted', 'datasheet', 'test_report', 'supporting'],
  // `primary` is the trade licence of the proposed company.
  party_approval: ['primary', 'supporting'],
};

type TextField =
  | 'wbsNodeId'
  | 'activityNodeId'
  | 'specSection'
  | 'countryOfOrigin'
  | 'drawingRef'
  | 'sampleDescription'
  | 'proposedAs'
  | 'companyName'
  | 'tradeLicenceNo'
  | 'approvedActivities';

interface Requirement {
  readonly fields: readonly TextField[];
  readonly files: readonly SubmittalFileRole[];
}

const METHOD: Requirement = { fields: ['activityNodeId'], files: ['primary', 'hazard_summary'] };

const REQUIREMENTS: Readonly<Record<SubmittalKind, Requirement>> = {
  mas: {
    fields: ['specSection', 'countryOfOrigin'],
    files: ['datasheet', 'compliance_statement'],
  },
  shop_drawing: { fields: ['wbsNodeId', 'drawingRef'], files: ['primary'] },
  method_statement: METHOD,
  rams: METHOD,
  // The register links an approved file to a sheet by its number (design 02 §3.3).
  drawing: { fields: ['drawingRef'], files: ['primary'] },
  specification: { fields: ['specSection'], files: ['primary'] },
  material_sample: { fields: ['specSection', 'sampleDescription'], files: ['sample_submitted'] },
  // A supplier may hold no classification and a new company no reference, so neither is asked.
  party_approval: {
    fields: ['proposedAs', 'companyName', 'tradeLicenceNo', 'approvedActivities'],
    files: ['primary'],
  },
};

const blank = (value: string | null): boolean => value === null || value.trim() === '';

/** The names of what is missing, in a stable order, for the 422 that answers a submit. */
export function missingFields(kind: SubmittalKind, content: SubmittalContent): string[] {
  const { fields, files } = REQUIREMENTS[kind];
  return [
    ...(blank(content.titleEn) && blank(content.titleAr) ? ['title'] : []),
    ...(blank(content.disciplineCode) ? ['disciplineCode'] : []),
    ...fields.filter((field) => blank(content[field])),
    ...files.filter((role) => !content.fileRoles.includes(role)).map((role) => `files.${role}`),
  ];
}

/** The kinds whose approved primary file is a sheet of the drawing register. */
export const DRAWING_KINDS = [
  'shop_drawing',
  'drawing',
] as const satisfies readonly SubmittalKind[];

export const isDrawingKind = (kind: SubmittalKind): boolean =>
  (DRAWING_KINDS as readonly SubmittalKind[]).includes(kind);
