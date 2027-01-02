/**
 * The draft as the form holds it, every field a string, and the way back. The contract's own
 * schema decides what can be saved, so the screen and the server cannot disagree.
 */
import {
  type CertificateKind,
  isMoneyGuardIssue,
  type RequirementClause,
  type RequirementDraft,
  type SaveRequirementDraft,
  saveRequirementDraftSchema,
} from '@pm/contracts';

export const CLAUSE_KINDS = [
  'at_least',
  'at_most',
  'equal',
  'between',
  'one_of',
  'yes_no',
  'standard',
  'judged',
] as const satisfies readonly RequirementClause['kind'][];
export type ClauseKind = (typeof CLAUSE_KINDS)[number];

/** `key` keeps a row's inputs with it when rows above are removed. */
export interface ClauseForm {
  readonly key: string;
  readonly clause: string;
  readonly kind: ClauseKind;
  readonly mandatory: boolean;
  readonly textEn: string;
  readonly textAr: string;
  readonly value: string;
  readonly min: string;
  readonly max: string;
  readonly unit: string;
  /** One per line. */
  readonly options: string;
  readonly expected: 'yes' | 'no';
  /** One per line. */
  readonly standards: string;
  readonly match: 'all' | 'any';
}

export interface MakerForm {
  readonly key: string;
  readonly name: string;
  readonly origin: string;
  readonly note: string;
}

export interface CertificateForm {
  readonly key: string;
  readonly kind: CertificateKind;
  readonly labelEn: string;
  readonly labelAr: string;
}

export interface DraftForm {
  readonly nameEn: string;
  readonly nameAr: string;
  readonly disciplineCode: string;
  readonly specSectionId: string;
  readonly orEqual: boolean;
  readonly clauses: readonly ClauseForm[];
  readonly makers: readonly MakerForm[];
  readonly certificates: readonly CertificateForm[];
}

let rows = 0;
const nextKey = () => `row-${String((rows += 1))}`;

export const emptyClause = (): ClauseForm => ({
  key: nextKey(),
  clause: '',
  kind: 'at_least',
  mandatory: true,
  textEn: '',
  textAr: '',
  value: '',
  min: '',
  max: '',
  unit: '',
  options: '',
  expected: 'yes',
  standards: '',
  match: 'all',
});

export const emptyMaker = (): MakerForm => ({ key: nextKey(), name: '', origin: '', note: '' });

export const emptyCertificate = (): CertificateForm => ({
  key: nextKey(),
  kind: 'civil_defence',
  labelEn: '',
  labelAr: '',
});

function clauseForm(row: RequirementClause): ClauseForm {
  const form = {
    ...emptyClause(),
    clause: row.clause,
    kind: row.kind,
    mandatory: row.mandatory,
    textEn: row.text.en,
    textAr: row.text.ar,
  };
  switch (row.kind) {
    case 'at_least':
    case 'at_most':
    case 'equal':
      return { ...form, value: String(row.value), unit: row.unit };
    case 'between':
      return { ...form, min: String(row.min), max: String(row.max), unit: row.unit };
    case 'one_of':
      return { ...form, options: row.options.join('\n') };
    case 'yes_no':
      return { ...form, expected: row.expected ? 'yes' : 'no' };
    case 'standard':
      return { ...form, standards: row.standards.join('\n'), match: row.match };
    case 'judged':
      return form;
  }
}

export function formOf(
  draft: Pick<RequirementDraft, 'nameEn' | 'nameAr' | 'disciplineCode' | 'specSectionId' | 'body'>,
): DraftForm {
  const { body } = draft;
  return {
    nameEn: draft.nameEn,
    nameAr: draft.nameAr,
    disciplineCode: draft.disciplineCode,
    specSectionId: draft.specSectionId,
    orEqual: body.orEqual,
    clauses: body.clauses.map(clauseForm),
    makers: body.makers.map(({ name, origin, note }) => ({
      key: nextKey(),
      name,
      origin: origin ?? '',
      note: note ?? '',
    })),
    certificates: body.certificates.map(({ kind, label }) => ({
      key: nextKey(),
      kind,
      labelEn: label.en,
      labelAr: label.ar,
    })),
  };
}

/** Anything that is not a plain number becomes `NaN`, which the schema refuses. */
const numberOf = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));
const linesOf = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
const optional = (text: string) => (text.trim() === '' ? null : text);

function clauseBody(row: ClauseForm) {
  const base = {
    clause: row.clause,
    text: { en: row.textEn, ar: row.textAr },
    mandatory: row.mandatory,
    kind: row.kind,
  };
  switch (row.kind) {
    case 'at_least':
    case 'at_most':
    case 'equal':
      return { ...base, value: numberOf(row.value), unit: row.unit };
    case 'between':
      return { ...base, min: numberOf(row.min), max: numberOf(row.max), unit: row.unit };
    case 'one_of':
      return { ...base, options: linesOf(row.options) };
    case 'yes_no':
      return { ...base, expected: row.expected === 'yes' };
    case 'standard':
      return { ...base, standards: linesOf(row.standards), match: row.match };
    case 'judged':
      return base;
  }
}

const candidateOf = (form: DraftForm) => ({
  nameEn: form.nameEn,
  nameAr: form.nameAr,
  disciplineCode: form.disciplineCode,
  specSectionId: form.specSectionId,
  body: {
    orEqual: form.orEqual,
    clauses: form.clauses.map(clauseBody),
    makers: form.makers.map(({ name, origin, note }) => ({
      name,
      origin: optional(origin),
      note: optional(note),
    })),
    certificates: form.certificates.map(({ kind, labelEn, labelAr }) => ({
      kind,
      label: { en: labelEn, ar: labelAr },
    })),
  },
});

export type FieldError = 'required' | 'invalid' | 'money' | 'twice';
export type FieldErrors = ReadonlyMap<string, FieldError>;

/** The value the candidate holds at a path of the schema. */
const at = (root: unknown, path: readonly PropertyKey[]) =>
  path.reduce<unknown>(
    (node, step) => (node as Record<PropertyKey, unknown> | undefined)?.[step],
    root,
  );

const LISTS = new Set(['body.clauses', 'body.makers']);

const ROW_LISTS = ['clauses', 'makers', 'certificates'] as const;

/** A row is named by its key, so that its marks stay with it when rows above are removed. */
function byRowKey(form: DraftForm, path: readonly PropertyKey[]): readonly PropertyKey[] {
  const [root, step, index, ...field] = path;
  const list = ROW_LISTS.find((name) => name === step);
  if (root !== 'body' || list === undefined || typeof index !== 'number') return path;
  return [root, list, form[list][index]?.key ?? index, ...field];
}

export function saveOf(
  form: DraftForm,
): { ok: true; save: SaveRequirementDraft } | { ok: false; errors: FieldErrors } {
  const candidate = candidateOf(form);
  const parsed = saveRequirementDraftSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, save: parsed.data };
  const errors = new Map<string, FieldError>();
  for (const issue of parsed.error.issues) {
    // A list of lines is one field on the screen.
    const path = issue.path.filter(
      (step, index) =>
        !(
          typeof step === 'number' &&
          ['options', 'standards'].includes(String(issue.path[index - 1]))
        ),
    );
    const value = at(candidate, path);
    const name = byRowKey(form, path).join('.');
    const isEmpty =
      (typeof value === 'string' && value.trim() === '') ||
      (Array.isArray(value) && value.length === 0);
    const error: FieldError = isMoneyGuardIssue(issue)
      ? 'money'
      : LISTS.has(name)
        ? 'twice'
        : isEmpty
          ? 'required'
          : 'invalid';
    if (!errors.has(name)) errors.set(name, error);
  }
  return { ok: false, errors };
}
