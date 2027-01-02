import {
  ANSWER_CODES,
  type CompiledForm,
  type FormDefinition,
  type FormField,
  type FormFieldOf,
  validateAnswers,
  type ValidateMode,
} from '@pm/forms';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';

/** What a person's clock may be ahead of the server's before a time counts as the future. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export type Answers = Readonly<Record<string, unknown>>;

/** The parts of a checklist item's answer that are read here. */
interface CheckValue {
  readonly note?: string;
  readonly photos?: readonly string[];
}

export interface Answer {
  readonly field: FormField;
  readonly value: unknown;
  readonly path: readonly (string | number)[];
}

const isRow = (row: unknown): row is Answers => typeof row === 'object' && row !== null;

/** Every given answer of a stored or checked document, repeating sections included. */
export function eachAnswer(definition: FormDefinition, values: Answers): Answer[] {
  return definition.sections.flatMap((section) => {
    const read = (row: Answers, prefix: readonly (string | number)[]): Answer[] =>
      section.fields.flatMap((field) => {
        const value = row[field.key];
        return value === undefined ? [] : [{ field, value, path: [...prefix, field.key] }];
      });
    if (section.repeat === undefined) return read(values, ['values']);
    const rows = values[section.key];
    if (!Array.isArray(rows)) return [];
    // A request may name a row that is no object; the validator reports it, and it holds nothing.
    return (rows as unknown[])
      .filter(isRow)
      .flatMap((row) => read(row, ['values', section.key, String(row['rowId'])]));
  });
}

export const signatureFields = (definition: FormDefinition): FormFieldOf<'signature'>[] =>
  definition.sections
    .flatMap((section) => section.fields)
    .filter((field): field is FormFieldOf<'signature'> => field.type === 'signature');

/** Whether the form asks what place it is about. */
export const asksForPlace = (definition: FormDefinition): boolean =>
  definition.sections
    .flatMap((section) => section.fields)
    .some((field) => field.type === 'location' && field.primaryLocation === true);

export interface CheckedAnswers {
  /** Canonical, with the calculated fields, without hidden or refused ones and signatures. */
  readonly values: Record<string, unknown>;
  readonly issues: readonly {
    readonly path: readonly (string | number)[];
    readonly code: string;
  }[];
}

/**
 * The shared engine's verdict. `draft` lets answers be missing; `lock` demands all that a
 * submission needs except the signature, which is given by signing and never typed.
 */
export function checkAnswers(
  compiled: CompiledForm,
  input: Answers,
  mode: Extract<ValidateMode, 'draft' | 'lock'>,
  at: Date,
): CheckedAnswers {
  const result = validateAnswers(compiled, input, {
    mode,
    notFuture: {
      today: dubaiDateOf(at),
      latestInstant: new Date(at.getTime() + CLOCK_SKEW_MS).toISOString(),
    },
  });
  const typed = eachAnswer(compiled.definition, input)
    .filter(({ field }) => field.type === 'signature')
    .map(({ path }) => ({ path, code: ANSWER_CODES.notAllowed }));
  const signatures = new Set(signatureFields(compiled.definition).map((field) => field.key));
  const values = Object.fromEntries(
    Object.entries(result.values).filter(([key]) => !signatures.has(key)),
  );
  return { values, issues: [...result.issues, ...typed] };
}

/** The words a person typed, each with the field it stands in, for the money check. */
export function answerTexts(
  definition: FormDefinition,
  values: Answers,
): { readonly field: string; readonly text: string }[] {
  return eachAnswer(definition, values).flatMap(({ field, value, path }) => {
    const text =
      field.type === 'text'
        ? (value as string)
        : field.type === 'check'
          ? (value as CheckValue).note
          : undefined;
    return text === undefined ? [] : [{ field: path.join('.'), text }];
  });
}

export interface ChosenLocation {
  readonly lbsNodeId: string;
  readonly drawingPinId?: string | undefined;
  readonly primary: boolean;
}

export function answerLocations(definition: FormDefinition, values: Answers): ChosenLocation[] {
  return eachAnswer(definition, values).flatMap(({ field, value }) =>
    field.type === 'location'
      ? [
          {
            ...(value as Omit<ChosenLocation, 'primary'>),
            primary: field.primaryLocation === true,
          },
        ]
      : [],
  );
}

/** The ids of the files the answers point at, photos of checklist items included. */
export function answerFileIds(definition: FormDefinition, values: Answers): string[] {
  const ids = eachAnswer(definition, values).flatMap(({ field, value }) => {
    if (field.type === 'attachment') return value as string[];
    return field.type === 'check' ? [...((value as CheckValue).photos ?? [])] : [];
  });
  return [...new Set(ids)].sort();
}
