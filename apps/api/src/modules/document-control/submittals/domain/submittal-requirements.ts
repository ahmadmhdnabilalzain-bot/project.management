/** What each kind needs before it can be submitted (spec 02 R-24, design 02 §2.5.1). */
export const SUBMITTAL_KINDS = ['mas', 'shop_drawing'] as const;
export type SubmittalKind = (typeof SUBMITTAL_KINDS)[number];

export const SUBMITTAL_FILE_ROLES = ['primary', 'datasheet', 'compliance_statement'] as const;
export type SubmittalFileRole = (typeof SUBMITTAL_FILE_ROLES)[number];

export interface SubmittalContent {
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly disciplineCode: string | null;
  readonly wbsNodeId: string | null;
  readonly specSection: string | null;
  readonly countryOfOrigin: string | null;
  readonly drawingRef: string | null;
  /** The roles of the files that are uploaded and scanned. */
  readonly fileRoles: readonly SubmittalFileRole[];
}

type TextField = 'wbsNodeId' | 'specSection' | 'countryOfOrigin' | 'drawingRef';

interface Requirement {
  readonly fields: readonly TextField[];
  readonly files: readonly SubmittalFileRole[];
}

const REQUIREMENTS: Readonly<Record<SubmittalKind, Requirement>> = {
  mas: {
    fields: ['specSection', 'countryOfOrigin'],
    files: ['datasheet', 'compliance_statement'],
  },
  shop_drawing: { fields: ['wbsNodeId', 'drawingRef'], files: ['primary'] },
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
