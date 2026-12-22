import type { CompiledForm } from '../compile/compile.js';
import type { FormSection } from '../dsl/definition.js';
import {
  createStepMeter,
  evaluate,
  evaluateCondition,
  ExprError,
  type ExprLookup,
  type ParsedExpr,
  type StepMeter,
  type Value,
} from '../expr/index.js';
import { ANSWER_CODES } from './codes.js';
import { answerIssue, type IssueList } from './issue.js';

type Path = readonly (string | number)[];

/** Raised once when the ceiling of the whole pass is hit: nothing more can be evaluated. */
export class PassExhausted extends Error {}

/** Evaluates a form's expressions under one shared step ceiling and collects what fails. */
export class Evaluator {
  private readonly meter: StepMeter;

  constructor(
    private readonly compiled: CompiledForm,
    private readonly issues: IssueList,
  ) {
    this.meter = createStepMeter(compiled.exprLimits.maxPassSteps);
  }

  expression(key: string): ParsedExpr | undefined {
    return this.compiled.expressions.get(key);
  }

  /** A missing condition holds. A condition that fails is false, and reported. */
  condition(key: string, env: ExprLookup, path: Path, whenAbsent = true): boolean {
    const parsed = this.expression(key);
    if (parsed === undefined) return whenAbsent;
    return this.guard(path, () => evaluateCondition(parsed, env, this.options())) ?? false;
  }

  value(key: string, env: ExprLookup, path: Path): Value {
    const parsed = this.expression(key);
    if (parsed === undefined) return null;
    return this.guard(path, () => evaluate(parsed, env, this.options())) ?? null;
  }

  /** Work done outside the interpreter counts against the same ceiling. */
  charge(steps: number, path: Path): void {
    this.guard(path, () => {
      this.meter.charge(steps);
    });
  }

  refuse(path: Path, exprCode: string): void {
    this.issues.push(answerIssue(ANSWER_CODES.expression, path, { exprCode }));
  }

  private options() {
    return { limits: this.compiled.exprLimits, meter: this.meter };
  }

  private guard<T>(path: Path, run: () => T): T | undefined {
    try {
      return run();
    } catch (error) {
      if (!(error instanceof ExprError)) throw error;
      this.refuse(path, error.code);
      if (error.params['budget'] === 'pass') throw new PassExhausted();
      return undefined;
    }
  }
}

/** A row's own fields by bare key, over everything outside the row. */
export function rowScope(outer: ExprLookup, row: ReadonlyMap<string, Value>): ExprLookup {
  return {
    has: (key) => row.has(key) || outer.has(key),
    get: (key) => (row.has(key) ? row.get(key) : outer.get(key)),
  };
}

export const sectionIndexOf = (compiled: CompiledForm, section: FormSection): number =>
  compiled.definition.sections.indexOf(section);
