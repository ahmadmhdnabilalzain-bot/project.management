import type { CompiledForm } from '../compile/compile.js';
import type { FormField, FormSection } from '../dsl/definition.js';
import { ANSWER_CODES } from './codes.js';
import { answerProblem, type ValidateContext, type ValidateMode } from './field-checks.js';
import { answerIssue, type AnswerIssue } from './issue.js';
import { resolveState, type ResolvedState } from './resolve.js';
import { checkRules } from './rules.js';
import { pathKey } from './structure.js';

export interface ValidationResult {
  readonly ok: boolean;
  /**
   * Canonical answers with the computed values. Refused and hidden answers are left out,
   * and so are signatures in `lock` mode.
   */
  readonly values: Readonly<Record<string, unknown>>;
  readonly issues: readonly AnswerIssue[];
}

/** Server and web run this same function over the same definition (design §3.2). */
export function validateAnswers(
  compiled: CompiledForm,
  input: unknown,
  context: ValidateContext,
): ValidationResult {
  const state = resolveState(compiled, input);
  // Nothing further can be judged for a refused document or an unfinished pass.
  if (!state.answers.refused && !state.exhausted) {
    for (const section of compiled.definition.sections) checkSection(state, section, context);
    checkRules(compiled, state, context.mode);
  }
  const { issues } = state.answers;
  const values = storedValues(compiled, state, context.mode);
  const found = issues.report();
  return { ok: found.length === 0, values, issues: found };
}

interface Place {
  readonly id: string;
  readonly path: readonly (string | number)[];
  readonly answers: ReadonlyMap<string, unknown>;
}

function checkSection(state: ResolvedState, section: FormSection, context: ValidateContext): void {
  if (section.repeat === undefined) {
    for (const field of section.fields) {
      const path = ['values', field.key];
      checkField(state, field, { id: field.key, path, answers: state.answers.fields }, context);
    }
    return;
  }
  const rows = state.answers.rows.get(section.key) ?? [];
  const path = ['values', section.key];
  if (!state.visibleSections.has(section.key)) {
    if (rows.length > 0) state.answers.issues.push(answerIssue(ANSWER_CODES.hidden, path));
    return;
  }
  const { min } = section.repeat;
  const refused = state.answers.issues.some((found) => pathKey(found.path) === pathKey(path));
  if (context.mode !== 'draft' && !refused && rows.length < min) {
    state.answers.issues.push(answerIssue(ANSWER_CODES.rowsTooFew, path, { limit: min }));
  }
  for (const row of rows) {
    for (const field of section.fields) {
      const place = {
        id: `${section.key}.${row.rowId}.${field.key}`,
        path: ['values', section.key, row.rowId, field.key],
        answers: row.values,
      };
      checkField(state, field, place, context);
    }
  }
}

function checkField(
  state: ResolvedState,
  field: FormField,
  place: Place,
  context: ValidateContext,
): void {
  if (isLeftOut(field, context.mode)) return;
  const answer = place.answers.get(field.key);
  const { issues, rejected } = state.answers;
  if (!state.visible.has(place.id)) {
    if (answer !== undefined) issues.push(answerIssue(ANSWER_CODES.hidden, place.path));
    return;
  }
  if (answer === undefined) {
    const missing = context.mode !== 'draft' && state.required.has(place.id);
    if (missing && !rejected.has(pathKey(place.path))) {
      issues.push(answerIssue(ANSWER_CODES.required, place.path));
    }
    return;
  }
  const code = answerProblem(field, answer, context);
  if (code !== undefined) issues.push(answerIssue(code, place.path));
}

const isLeftOut = (field: FormField, mode: ValidateMode): boolean =>
  mode === 'lock' && field.type === 'signature';

/** Fields in definition order, computed values from the server, nothing hidden. */
function storedValues(
  compiled: CompiledForm,
  state: ResolvedState,
  mode: ValidateMode,
): Record<string, unknown> {
  const read = (field: FormField, id: string, answers: ReadonlyMap<string, unknown>) => {
    if (!state.visible.has(id) || isLeftOut(field, mode)) return [];
    const value = field.type === 'computed' ? state.computed.get(id) : answers.get(field.key);
    return value === undefined ? [] : [[field.key, value] as const];
  };
  const entries: (readonly [string, unknown])[] = [];
  for (const section of compiled.definition.sections) {
    if (section.repeat === undefined) {
      for (const field of section.fields) {
        entries.push(...read(field, field.key, state.answers.fields));
      }
      continue;
    }
    if (!state.visibleSections.has(section.key)) continue;
    const rows = (state.answers.rows.get(section.key) ?? []).map((row) =>
      Object.fromEntries([
        ['rowId', row.rowId],
        ...section.fields.flatMap((field) =>
          read(field, `${section.key}.${row.rowId}.${field.key}`, row.values),
        ),
      ]),
    );
    if (rows.length > 0) entries.push([section.key, rows]);
  }
  return Object.fromEntries(entries);
}
