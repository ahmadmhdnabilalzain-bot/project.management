import {
  createSubmittalRequestSchema,
  updateSubmittalRequestSchema,
  type CreateSubmittalRequest,
  type SubmittalKind,
  type SubmittalResponse,
  type UpdateSubmittalRequest,
} from '@pm/contracts';

export const DRAFT_FIELDS = [
  'titleEn',
  'titleAr',
  'disciplineCode',
  'wbsNodeId',
  'activityNodeId',
  'specSection',
  'countryOfOrigin',
  'drawingRef',
  'sampleDescription',
  'proposedAs',
  'companyName',
  'tradeLicenceNo',
  'companyClassification',
  'approvedActivities',
  'companyReferences',
  'municipalityNote',
] as const;
export type DraftField = (typeof DRAFT_FIELDS)[number];
export type DraftValues = Readonly<Record<DraftField, string>>;

export const valuesOf = (submittal?: SubmittalResponse): DraftValues => ({
  titleEn: submittal?.titleEn ?? '',
  titleAr: submittal?.titleAr ?? '',
  disciplineCode: submittal?.disciplineCode ?? '',
  wbsNodeId: submittal?.wbsNodeId ?? '',
  activityNodeId: submittal?.activityNodeId ?? '',
  specSection: submittal?.specSection ?? '',
  countryOfOrigin: submittal?.countryOfOrigin ?? '',
  drawingRef: submittal?.drawingRef ?? '',
  sampleDescription: submittal?.sampleDescription ?? '',
  proposedAs: submittal?.proposedAs ?? '',
  companyName: submittal?.companyName ?? '',
  tradeLicenceNo: submittal?.tradeLicenceNo ?? '',
  companyClassification: submittal?.companyClassification ?? '',
  approvedActivities: submittal?.approvedActivities ?? '',
  companyReferences: submittal?.companyReferences ?? '',
  municipalityNote: submittal?.municipalityNote ?? '',
});

/** The fields that only some kinds ask for. Every other field is asked of all of them. */
const OWN_FIELDS: Readonly<Record<SubmittalKind, readonly DraftField[]>> = {
  mas: ['countryOfOrigin'],
  shop_drawing: ['drawingRef'],
  method_statement: ['activityNodeId'],
  rams: ['activityNodeId'],
  drawing: ['drawingRef'],
  specification: [],
  material_sample: ['sampleDescription'],
  party_approval: [
    'proposedAs',
    'companyName',
    'tradeLicenceNo',
    'companyClassification',
    'approvedActivities',
    'companyReferences',
    'municipalityNote',
  ],
};
const SOMETIMES = new Set(Object.values(OWN_FIELDS).flat());

export const fieldsOf = (kind: SubmittalKind): readonly DraftField[] =>
  DRAFT_FIELDS.filter((field) => !SOMETIMES.has(field) || OWN_FIELDS[kind].includes(field));

export type DraftErrors = Partial<Record<DraftField, 'titleNeeded' | 'invalid' | 'packageGone'>>;

type Checked<T> = { readonly body: T } | { readonly errors: DraftErrors };

/** The contract's own rules, so that the form and the server cannot disagree. */
function check<T>(
  schema: typeof createSubmittalRequestSchema | typeof updateSubmittalRequestSchema,
  body: Record<string, unknown>,
  values: DraftValues,
): Checked<T> {
  const result = schema.safeParse(body);
  const errors: DraftErrors = {};
  if (values.titleEn.trim() === '' && values.titleAr.trim() === '') errors.titleEn = 'titleNeeded';
  for (const issue of result.success ? [] : result.error.issues) {
    const field = DRAFT_FIELDS.find((name) => name === issue.path[0]);
    if (field) errors[field] ??= 'invalid';
  }
  if (result.success && Object.keys(errors).length === 0) return { body: result.data as T };
  return { errors };
}

export function newDraft(
  kind: SubmittalKind,
  values: DraftValues,
): Checked<CreateSubmittalRequest> {
  const filled = fieldsOf(kind).flatMap((field): [DraftField, string][] =>
    values[field].trim() === '' ? [] : [[field, values[field].trim()]],
  );
  return check(createSubmittalRequestSchema, { kind, ...Object.fromEntries(filled) }, values);
}

/** Only what changed is sent; an emptied field is cleared. Nothing changed is no request. */
export function draftChanges(
  submittal: SubmittalResponse,
  values: DraftValues,
): Checked<UpdateSubmittalRequest> | undefined {
  const before = valuesOf(submittal);
  const changed = fieldsOf(submittal.kind).flatMap((field): [DraftField, string | null][] =>
    values[field].trim() === before[field]
      ? []
      : [[field, values[field].trim() === '' ? null : values[field].trim()]],
  );
  if (changed.length === 0) return undefined;
  return check(updateSubmittalRequestSchema, Object.fromEntries(changed), values);
}
