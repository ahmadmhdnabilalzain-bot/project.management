import { ApiError } from '../../api/errors';
import {
  createFormCompiler,
  resolveForm,
  type FormDefinition,
  type FormField,
  type FormSection,
  type Resolution,
} from '@pm/forms';

/** The form engine, the same one the server runs: what is shown and asked for never differs. */
const compiler = createFormCompiler();

export type Values = Readonly<Record<string, unknown>>;
export type Row = Readonly<Record<string, unknown>> & { readonly rowId: string };

export const definitionOf = (document: Values): FormDefinition =>
  document as unknown as FormDefinition;

export function resolve(versionId: string, document: Values, values: Values): Resolution {
  const compiled = compiler.compile({ versionId, state: 'published', definition: document });
  return resolveForm(compiled, values);
}

/** How the engine names a field: `field`, or `section.rowId.field` in a repeating section. */
export const fieldKey = (section: FormSection, field: FormField, row?: Row): string =>
  row === undefined ? field.key : `${section.key}.${row.rowId}.${field.key}`;

export const rowsOf = (values: Values, section: FormSection): readonly Row[] => {
  const rows = values[section.key];
  return Array.isArray(rows) ? (rows as Row[]) : [];
};

/** An answer that is empty is not sent: the engine reads "not answered" from its absence. */
export function withAnswer(values: Values, key: string, answer: unknown): Values {
  const rest = Object.fromEntries(Object.entries(values).filter(([name]) => name !== key));
  const empty =
    answer === undefined || answer === '' || (Array.isArray(answer) && answer.length === 0);
  return empty ? rest : { ...rest, [key]: answer };
}

/**
 * What is sent: without answers to fields the form now hides, which the server would refuse,
 * and without calculated ones, which are the server's.
 */
export function sendable(
  definition: FormDefinition,
  values: Values,
  { visible }: Pick<Resolution, 'visible'>,
): Record<string, unknown> {
  const kept = (section: FormSection, from: Values, row?: Row) =>
    section.fields
      .filter((field) => field.type !== 'computed' && field.type !== 'signature')
      .filter((field) => from[field.key] !== undefined)
      .filter((field) => visible.has(fieldKey(section, field, row)))
      .map((field) => [field.key, from[field.key]] as const);
  return Object.fromEntries(
    definition.sections.flatMap((section): (readonly [string, unknown])[] => {
      if (section.repeat === undefined) return kept(section, values);
      const rows = rowsOf(values, section).map((row) => ({
        rowId: row.rowId,
        ...Object.fromEntries(kept(section, row, row)),
      }));
      return rows.length === 0 ? [] : [[section.key, rows]];
    }),
  );
}

/** The server's refusal of single answers, by the engine's name of the field. */
export function answerErrors(error: unknown): ReadonlyMap<string, string> {
  if (!(error instanceof ApiError)) return new Map();
  return new Map(
    (error.problem?.errors ?? [])
      .filter(({ path }) => path.startsWith('values.'))
      .map(({ path, message }) => [path.slice('values.'.length), message]),
  );
}

type CheckField = Extract<FormField, { type: 'check' }>;
type CheckResult = 'yes' | 'no' | 'na';

/** Whether the server accepts a note beside this result (the rule of `@pm/forms`). */
export const takesNote = (field: CheckField, value: CheckResult): boolean =>
  (field.note !== undefined && field.note !== 'off') ||
  (value === 'na' && field.naRequiresReason === true);

/** A note box is offered where there is something to explain, so that a passed item stays short. */
export const showsNote = (
  field: CheckField,
  value: CheckResult,
  note: string | undefined,
): boolean =>
  takesNote(field, value) &&
  (Boolean(note) || field.note === 'optional' || value !== (field.passValue ?? 'yes'));
