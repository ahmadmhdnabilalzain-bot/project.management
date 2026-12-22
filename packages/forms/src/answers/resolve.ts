import type { CompiledForm, CompiledNode } from '../compile/compile.js';
import type { FormSection } from '../dsl/definition.js';
import type { Value } from '../expr/index.js';
import { Evaluator, PassExhausted, rowScope } from './evaluation.js';
import { toComputedWire, toExprValue } from './expr-values.js';
import type { AnswerIssue } from './issue.js';
import { readAnswers, type Answers } from './structure.js';

/** Keys are a field key, or `section.rowId.field` inside a repeating section. */
export interface Resolution {
  readonly visible: ReadonlySet<string>;
  readonly required: ReadonlySet<string>;
  readonly computed: ReadonlyMap<string, string | boolean>;
  readonly issues: readonly AnswerIssue[];
}

export interface ResolvedState {
  readonly answers: Answers;
  readonly evaluator: Evaluator;
  /** Values as expressions see them, outside any row. */
  readonly env: Map<string, Value>;
  readonly rowEnvs: Map<string, Map<string, Value>[]>;
  readonly visibleSections: Set<string>;
  readonly visible: Set<string>;
  readonly required: Set<string>;
  readonly computed: Map<string, string | boolean>;
  /** The pass ran out of steps: what it did not evaluate must not be judged. */
  exhausted: boolean;
}

type FieldNode = Extract<CompiledNode, { kind: 'field' }>;

/** Visibility, computed values, then required flags (design §3.2 step 2). Pure. */
export function resolveState(compiled: CompiledForm, input: unknown): ResolvedState {
  const answers = readAnswers(compiled, input);
  const state = initialState(compiled, answers);
  try {
    for (const key of compiled.order) resolveNode(compiled, state, key);
    for (const key of compiled.order) markRequired(compiled, state, key);
  } catch (error) {
    if (!(error instanceof PassExhausted)) throw error;
    state.exhausted = true;
  }
  return state;
}

export function resolveForm(compiled: CompiledForm, values: unknown): Resolution {
  const { answers, visible, required, computed } = resolveState(compiled, values);
  return { visible, required, computed, issues: answers.issues.report() };
}

/** Every name an expression may read exists from the start, as unanswered. */
function initialState(compiled: CompiledForm, answers: Answers): ResolvedState {
  const env = new Map<string, Value>();
  const rowEnvs = new Map<string, Map<string, Value>[]>();
  for (const section of compiled.definition.sections) {
    if (section.repeat === undefined) {
      for (const field of section.fields) env.set(field.key, null);
      continue;
    }
    const rows = answers.rows.get(section.key) ?? [];
    rowEnvs.set(
      section.key,
      rows.map(() => new Map(section.fields.map((field) => [field.key, null]))),
    );
    for (const field of section.fields) {
      env.set(
        `${section.key}.${field.key}`,
        rows.map(() => null),
      );
    }
  }
  return {
    answers,
    evaluator: new Evaluator(compiled, answers.issues),
    env,
    rowEnvs,
    visibleSections: new Set(),
    visible: new Set(),
    required: new Set(),
    computed: new Map(),
    exhausted: false,
  };
}

function resolveNode(compiled: CompiledForm, state: ResolvedState, key: string): void {
  const node = compiled.nodes.get(key);
  if (node === undefined) return;
  if (node.kind === 'section') {
    const at = `sections.${String(node.sectionIndex)}.visibleWhen`;
    const shown = state.evaluator.condition(at, state.env, ['values', key]);
    if (shown) state.visibleSections.add(key);
    return;
  }
  if (node.section.repeat === undefined) {
    const value = resolveField(state, node, {
      env: state.env,
      answers: state.answers.fields,
      id: node.field.key,
      path: ['values', node.field.key],
    });
    state.env.set(node.field.key, value);
    return;
  }
  resolveRows(state, node, node.section);
}

function resolveRows(state: ResolvedState, node: FieldNode, section: FormSection): void {
  const { key } = node.field;
  const rows = state.answers.rows.get(section.key) ?? [];
  const envs = state.rowEnvs.get(section.key) ?? [];
  const column = rows.map((row, index) => {
    const own = envs[index] ?? new Map<string, Value>();
    const value = resolveField(state, node, {
      env: rowScope(state.env, own),
      answers: row.values,
      id: `${section.key}.${row.rowId}.${key}`,
      path: ['values', section.key, row.rowId, key],
    });
    own.set(key, value);
    return value;
  });
  // Only scalars can be projected (`scopeFor`), so a list column is never read.
  state.env.set(`${section.key}.${key}`, column.filter((value) => !Array.isArray(value)) as Value);
}

interface Place {
  readonly env: ResolvedState['env'] | ReturnType<typeof rowScope>;
  readonly answers: ReadonlyMap<string, unknown>;
  readonly id: string;
  readonly path: readonly (string | number)[];
}

/** The value expressions read for this field: `null` when it is hidden or unanswered. */
function resolveField(state: ResolvedState, node: FieldNode, place: Place): Value {
  const { field } = node;
  const at = `${node.path.join('.')}.visibleWhen`;
  if (!state.visibleSections.has(node.section.key)) return null;
  if (!state.evaluator.condition(at, place.env, place.path)) return null;
  state.visible.add(place.id);
  if (field.type !== 'computed') return toExprValue(field, place.answers.get(field.key));

  const result = state.evaluator.value(`${node.path.join('.')}.expr`, place.env, place.path);
  if (result === null) return null;
  const wire = toComputedWire(field, result);
  if (wire === null) {
    state.evaluator.refuse(place.path, 'EXPR_RANGE');
    return null;
  }
  state.computed.set(place.id, wire);
  return toExprValue(field, wire);
}

/** After every value exists, because `requiredWhen` may read any field. */
function markRequired(compiled: CompiledForm, state: ResolvedState, key: string): void {
  const node = compiled.nodes.get(key);
  if (node?.kind !== 'field' || node.field.type === 'info' || node.field.type === 'computed')
    return;
  const { field, section } = node;
  const places =
    section.repeat === undefined
      ? [{ id: field.key, env: state.env, path: ['values', field.key] }]
      : (state.answers.rows.get(section.key) ?? []).map((row, index) => ({
          id: `${section.key}.${row.rowId}.${field.key}`,
          env: rowScope(state.env, state.rowEnvs.get(section.key)?.[index] ?? new Map()),
          path: ['values', section.key, row.rowId, field.key],
        }));
  for (const place of places) {
    if (!state.visible.has(place.id)) continue;
    const at = `${node.path.join('.')}.requiredWhen`;
    const isRequired =
      field.required === true || state.evaluator.condition(at, place.env, place.path, false);
    if (isRequired) state.required.add(place.id);
  }
}
