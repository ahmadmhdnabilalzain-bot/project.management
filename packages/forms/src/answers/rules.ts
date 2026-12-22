import type { CompiledForm } from '../compile/compile.js';
import type { FormSection } from '../dsl/definition.js';
import { collectRefs, type ExprLookup, type RefUse } from '../expr/index.js';
import { ANSWER_CODES } from './codes.js';
import { PassExhausted, rowScope, sectionIndexOf, type Evaluator } from './evaluation.js';
import type { ValidateMode } from './field-checks.js';
import { answerIssue } from './issue.js';
import type { ResolvedState } from './resolve.js';

/**
 * A draft skips a rule while something it reads is unanswered (design §3.2 step 4). Looking
 * costs steps: a column is read for every row, so the scan grows with the square of the rows.
 */
function hasItsData(
  refs: readonly RefUse[],
  env: ExprLookup,
  evaluator: Evaluator,
  path: readonly (string | number)[],
): boolean {
  return refs.every((ref) => {
    const value = env.get(ref.rows === undefined ? ref.field : `${ref.rows}.${ref.field}`);
    evaluator.charge(Array.isArray(value) ? value.length + 1 : 1, path);
    if (Array.isArray(value)) return value.some((item) => item !== null);
    return value !== null && value !== undefined;
  });
}

function places(state: ResolvedState, section: FormSection) {
  if (section.repeat === undefined) return [{ env: state.env, path: ['values', section.key] }];
  return (state.answers.rows.get(section.key) ?? []).map((row, index) => ({
    env: rowScope(state.env, state.rowEnvs.get(section.key)?.[index] ?? new Map()),
    path: ['values', section.key, row.rowId],
  }));
}

/** The cross-field rules of every visible section, per row inside a repeating one. */
export function checkRules(compiled: CompiledForm, state: ResolvedState, mode: ValidateMode): void {
  try {
    for (const section of compiled.definition.sections) {
      if (!state.visibleSections.has(section.key)) continue;
      const index = sectionIndexOf(compiled, section);
      section.rules?.forEach((rule, ruleIndex) => {
        const at = `sections.${String(index)}.rules.${String(ruleIndex)}.expr`;
        const parsed = state.evaluator.expression(at);
        if (parsed === undefined) return;
        const refs = collectRefs(parsed);
        for (const place of places(state, section)) {
          const skip =
            mode === 'draft' && !hasItsData(refs, place.env, state.evaluator, place.path);
          if (skip) continue;
          if (state.evaluator.condition(at, place.env, place.path)) continue;
          state.answers.issues.push({
            ...answerIssue(ANSWER_CODES.ruleFailed, place.path, { rule: ruleIndex }),
            message: rule.message,
          });
        }
      });
    }
  } catch (error) {
    if (!(error instanceof PassExhausted)) throw error;
  }
}
