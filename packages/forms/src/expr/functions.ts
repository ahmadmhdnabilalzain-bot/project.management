import type { Value } from './ast.js';
import { formatCivilDate, MAX_EPOCH_DAY, MIN_EPOCH_DAY, parseCivilDate } from './civil-date.js';
import { EXPR_ERROR_CODES, ExprError } from './errors.js';
import type { ExprLimits } from './limits.js';
import { asCondition, asList, asNumber, asText, finite, isAnswered, typeError } from './values.js';

/** What a whitelisted function may use. It cannot reach anything else. */
export interface FnContext {
  readonly limits: ExprLimits;
  /** Charges the evaluation's step budget for work done inside a function. */
  charge(steps: number): void;
}

interface FnBase {
  readonly minArgs: number;
  /** `undefined` means any number of arguments above the minimum. */
  readonly maxArgs: number | undefined;
}
export interface EagerFn extends FnBase {
  readonly kind: 'eager';
  run(args: readonly Value[], ctx: FnContext): Value;
}
/** Receives thunks so it can leave an argument unevaluated (`if` runs one branch only). */
export interface LazyFn extends FnBase {
  readonly kind: 'lazy';
  run(args: readonly (() => Value)[], ctx: FnContext): Value;
}
export type ExprFn = EagerFn | LazyFn;

const eager = (minArgs: number, maxArgs: number | undefined, run: EagerFn['run']): EagerFn => ({
  kind: 'eager',
  minArgs,
  maxArgs,
  run,
});

/** Argument `index` of `args`; the evaluator has already checked the arity. */
const arg = (args: readonly Value[], index: number): Value => args[index] ?? null;

function numbers(args: readonly Value[], name: string): number[] | null {
  const out: number[] = [];
  for (const [index, value] of args.entries()) {
    const n = asNumber(value, `${name} argument ${String(index + 1)}`);
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

/** Answered numeric elements of a list argument. Null when the whole argument is null. */
function answeredNumbers(value: Value, name: string, ctx: FnContext): number[] | null {
  const list = asList(value, name);
  if (list === null) return null;
  ctx.charge(list.length);
  return list.flatMap((item) => {
    const n = asNumber(item, name);
    return n === null ? [] : [n];
  });
}

/** Half away from zero on the binary double (design §2.5.4): `round(1.005, 2)` is `1`. */
function roundHalfAwayFromZero(x: number, digits: number): number {
  const factor = 10 ** digits;
  return (Math.sign(x) * Math.round(Math.abs(x) * factor)) / factor;
}

function describeLength(value: Value): number | null {
  if (value === null) return null;
  if (typeof value === 'string') return Array.from(value).length;
  if (Array.isArray(value)) return value.length;
  throw new ExprError(EXPR_ERROR_CODES.type, 'len expects text or a list', {
    params: { context: 'len' },
  });
}

/** A civil date argument as days since 1970-01-01. Null when unanswered, an error when malformed. */
function asEpochDay(value: Value, context: string): number | null {
  const text = asText(value, context);
  if (text === null) return null;
  const epochDay = parseCivilDate(text);
  if (epochDay === undefined) throw typeError('a civil date (YYYY-MM-DD)', text, context);
  return epochDay;
}

const MAX_DAY_OFFSET = 4_000_000;

const WHITELIST: Readonly<Record<string, ExprFn>> = {
  abs: eager(1, 1, (args) => {
    const x = asNumber(arg(args, 0), 'abs');
    return x === null ? null : Math.abs(x);
  }),
  min: eager(1, undefined, (args) => {
    const xs = numbers(args, 'min');
    return xs === null ? null : Math.min(...xs);
  }),
  max: eager(1, undefined, (args) => {
    const xs = numbers(args, 'max');
    return xs === null ? null : Math.max(...xs);
  }),
  round: eager(2, 2, (args) => {
    const x = asNumber(arg(args, 0), 'round');
    const digits = asNumber(arg(args, 1), 'round digits');
    if (x === null || digits === null) return null;
    if (!Number.isInteger(digits) || digits < 0 || digits > 6) {
      throw new ExprError(
        EXPR_ERROR_CODES.range,
        'round digits must be a whole number from 0 to 6',
        {
          params: { function: 'round' },
        },
      );
    }
    return finite(roundHalfAwayFromZero(x, digits), 'round');
  }),
  sum: eager(1, 1, (args, ctx) => {
    const xs = answeredNumbers(arg(args, 0), 'sum', ctx);
    return xs === null
      ? null
      : finite(
          xs.reduce((total, x) => total + x, 0),
          'sum',
        );
  }),
  count: eager(1, 1, (args, ctx) => {
    const list = asList(arg(args, 0), 'count');
    if (list === null) return null;
    ctx.charge(list.length);
    return list.filter((item) => item !== null).length;
  }),
  avg: eager(1, 1, (args, ctx) => {
    const xs = answeredNumbers(arg(args, 0), 'avg', ctx);
    if (xs === null || xs.length === 0) return null;
    return finite(xs.reduce((total, x) => total + x, 0) / xs.length, 'avg');
  }),
  count_where: eager(2, 2, (args, ctx) => {
    const subject = arg(args, 0);
    const wanted = arg(args, 1);
    if (wanted === null || Array.isArray(wanted)) return null;
    if (!Array.isArray(subject)) return subject === wanted ? 1 : 0;
    ctx.charge(subject.length);
    return subject.filter((item) => item === wanted).length;
  }),
  date_diff_days: eager(2, 2, (args) => {
    const later = asEpochDay(arg(args, 0), 'date_diff_days');
    const earlier = asEpochDay(arg(args, 1), 'date_diff_days');
    return later === null || earlier === null ? null : later - earlier;
  }),
  add_days: eager(2, 2, (args) => {
    const start = asEpochDay(arg(args, 0), 'add_days');
    const offset = asNumber(arg(args, 1), 'add_days');
    if (start === null || offset === null) return null;
    const target = start + offset;
    if (
      !Number.isInteger(offset) ||
      Math.abs(offset) > MAX_DAY_OFFSET ||
      target < MIN_EPOCH_DAY ||
      target > MAX_EPOCH_DAY
    ) {
      throw new ExprError(EXPR_ERROR_CODES.range, 'add_days result is outside years 0001 to 9999', {
        params: { function: 'add_days' },
      });
    }
    return formatCivilDate(target);
  }),
  is_answered: eager(1, 1, (args) => isAnswered(arg(args, 0))),
  coalesce: eager(1, undefined, (args) => args.find((value) => isAnswered(value)) ?? null),
  if: {
    kind: 'lazy',
    minArgs: 3,
    maxArgs: 3,
    run: (thunks) => {
      const [condition, whenTrue, whenFalse] = thunks;
      if (condition === undefined || whenTrue === undefined || whenFalse === undefined) return null;
      return asCondition(condition(), 'if condition') ? whenTrue() : whenFalse();
    },
  },
  len: eager(1, 1, (args) => describeLength(arg(args, 0))),
  contains: eager(2, 2, (args) => {
    const text = asText(arg(args, 0), 'contains');
    const part = asText(arg(args, 1), 'contains');
    return text !== null && part !== null && text.includes(part);
  }),
};

/**
 * The closed function table: a null-prototype, frozen object looked up with `Object.hasOwn`,
 * so `constructor`, `__proto__` and `toString` are ordinary unknown names (design §2.5.7).
 */
export const FUNCTIONS: Readonly<Record<string, ExprFn>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, ExprFn>, WHITELIST),
);

export function findFunction(name: string): ExprFn | undefined {
  return Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
}

/** Re-exported for the lint's reserved-word list. */
export const FUNCTION_NAMES: readonly string[] = Object.freeze(Object.keys(FUNCTIONS));
