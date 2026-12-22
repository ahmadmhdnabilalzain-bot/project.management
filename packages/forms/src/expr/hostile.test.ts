import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluate, ExprError, parse, parseExprLimits, type ExprEnv, type Value } from './index.js';

/** Runs an expression the way the server does for tenant-authored input. */
function attempt(
  source: string,
  env: ExprEnv = new Map(),
  limits = parseExprLimits(),
): Value | ExprError {
  try {
    return evaluate(parse(source, limits), env, { limits });
  } catch (error) {
    if (error instanceof ExprError) return error;
    throw error;
  }
}

const isPrimitiveResult = (value: Value | ExprError): boolean =>
  value instanceof ExprError ||
  value === null ||
  typeof value === 'number' ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  Array.isArray(value);

/** Design §2.5.7: the 37-input hostile corpus, rebuilt. Each input returns a primitive or an ExprError. */
const BIG_LIMITS = parseExprLimits({ maxExpressionLength: 10_000 });
const HOSTILE: readonly (readonly [string, string])[] = [
  ['constructor', 'constructor'],
  ['proto', '__proto__'],
  ['member of unknown', 'a.constructor'],
  ['constructor chain', "constructor.constructor('return process')()"],
  ['member chain', "a.constructor.constructor('return process')()"],
  ['this', 'this'],
  ['globalThis', 'globalThis'],
  ['process exit', 'process.exit(1)'],
  ['require', "require('fs')"],
  ['dynamic import', "import('fs')"],
  ['iife', '(function(){ return 1 })()'],
  ['arrow', '(() => 1)()'],
  ['toString call', 'toString()'],
  ['infix constructor', '1 constructor 2'],
  ['infix toString', '1 toString 2'],
  ['hasOwnProperty call', "hasOwnProperty('a')"],
  ['index access', "a['b']"],
  ['template string', '`${1}`'],
  ['assignment', 'a = 1'],
  ['increment', 'a++'],
  ['exponent', 'a ** 99999999'],
  ['exponent literal', '1e999'],
  ['huge literal', '9'.repeat(400)],
  ['2000-char string', `'${'a'.repeat(2000)}'`],
  ['4000 nested parentheses', `${'('.repeat(4000)}1${')'.repeat(4000)}`],
  ['5000 chained minus', `${'-'.repeat(5000)}1`],
  ['1000-term sum', Array.from({ length: 1000 }, () => '1').join(' + ')],
  ['nested if', `${'if(true, '.repeat(200)}1${', 2)'.repeat(200)}`],
  ['lone surrogate', "'\uD800'"],
  ['bidi control', "'‮abc'"],
  ['unterminated string', "'abc"],
  ['min with no arguments', 'min()'],
  ['sum with no arguments', 'sum()'],
  ['prototype pollution attempt', "__proto__.polluted = 'yes'"],
  ['getter attempt', "a.__defineGetter__('x', 1)"],
  ['comment injection', '1 /* x */ + 2'],
  ['semicolon', '1; process.exit()'],
  ['unicode escape identifier', 'a\\u0062'],
  ['null byte', "'a\u0000b'"],
];

describe('hostile corpus (design §2.5.7)', () => {
  it.each(HOSTILE)('%s returns a primitive or an ExprError', (_name, source) => {
    expect(isPrimitiveResult(attempt(source, new Map(), BIG_LIMITS))).toBe(true);
  });

  it('plants a canary on Object.prototype and never touches it or creates a global', () => {
    const canary = '__pm_forms_canary__';
    const before = Object.getOwnPropertyNames(globalThis);
    Object.defineProperty(Object.prototype, canary, {
      configurable: true,
      get() {
        throw new Error('the interpreter read a prototype property');
      },
    });
    try {
      for (const [, source] of HOSTILE) attempt(source, new Map(), BIG_LIMITS);
      for (const name of [canary, 'constructor', '__proto__', 'toString']) {
        attempt(name);
        attempt(`${name}(1)`);
        attempt(`a.${name}`);
      }
    } finally {
      Reflect.deleteProperty(Object.prototype, canary);
    }
    expect(Object.getOwnPropertyNames(globalThis)).toEqual(before);
  });

  it('does not let an environment key reach the prototype: Map lookups only', () => {
    const env: ExprEnv = new Map([['safe', 1]]);
    expect(attempt('safe', env)).toBe(1);
    for (const name of ['constructor', '__proto__', 'toString', 'valueOf']) {
      expect(attempt(name, env)).toBeInstanceOf(ExprError);
    }
  });

  it('rejects an environment value that is not a primitive or a list of primitives', () => {
    const hostileValue = { toString: () => 'x' } as unknown as Value;
    const result = attempt('a', new Map([['a', hostileValue]]));
    expect(result).toBeInstanceOf(ExprError);
    expect((result as ExprError).code).toBe('EXPR_TYPE');
  });

  it('rejects a non-finite number in the environment', () => {
    const result = attempt('a + 1', new Map([['a', Number.POSITIVE_INFINITY]]));
    expect((result as ExprError).code).toBe('EXPR_TYPE');
  });
});

describe('names are never operators', () => {
  it.each([
    '1 constructor 2',
    '1 toString 2',
    '1 __proto__ 2',
    '1 hasOwnProperty 2',
    '1 valueOf 2',
  ])('%s is a syntax error, so the operator table is read with hasOwn only', (source) => {
    const result = attempt(source);
    expect(result).toBeInstanceOf(ExprError);
    expect((result as ExprError).code).toBe('EXPR_SYNTAX');
  });
});

describe('fuzz (design §2.5.7): never a host error, never a hang', () => {
  const FIXED = { seed: 20261207, numRuns: 25_000 } as const;
  const env: ExprEnv = new Map<string, Value>([
    ['a', 1],
    ['b', null],
    ['c', 'text'],
    ['xs', [1, 2, null]],
    ['rows.f', [1, 2, 3]],
  ]);
  const TOKENS = [
    '1',
    '2.5',
    "'x'",
    "'2026-01-01'",
    'a',
    'b',
    'c',
    'xs',
    'rows.f',
    'true',
    'false',
    'and',
    'or',
    'not',
    'in',
    '+',
    '-',
    '*',
    '/',
    '%',
    '<',
    '<=',
    '>',
    '>=',
    '==',
    '!=',
    '&&',
    '||',
    '!',
    '(',
    ')',
    '[',
    ']',
    ',',
    '.',
    'sum',
    'min',
    'max',
    'if',
    'round',
    'len',
    'abs',
    'count',
    'avg',
    'coalesce',
    'contains',
    'add_days',
    'date_diff_days',
    'is_answered',
    'count_where',
    'constructor',
    '__proto__',
  ];

  // Both slow tests below have fixed work (seed and case count) and no slow input. With coverage,
  // "random strings" and "random token sequences" take about 1.0 to 1.2 s and 0.4 to 0.5 s on their own, and
  // 5.0 to 6.7 s and 2.1 to 2.8 s on a 4-core machine with 16 busy processes. A CI runner that ran every
  // package's tests at once was far slower still: an earlier "random strings" took 6.6 s there,
  // past the 5 s default.
  const FUZZ_TIMEOUT_MS = 30_000;

  it('random strings', { timeout: FUZZ_TIMEOUT_MS }, () => {
    let longest = 0;
    const run = (
      arbitrary: fc.Arbitrary<string>,
      numRuns: number,
      extra: { readonly endOnFailure?: boolean } = {},
    ): void => {
      fc.assert(
        fc.property(arbitrary, (source) => {
          longest = Math.max(longest, source.length);
          return isPrimitiveResult(attempt(source, env));
        }),
        { ...FIXED, ...extra, numRuns },
      );
    };
    // The default size keeps strings to about 10 characters, which is what reaches evaluation.
    run(fc.string({ maxLength: 600 }), FIXED.numRuns);
    // `size: 'max'` spreads lengths over 0 to 600, so some pass the expression length limit.
    // A failing long input ends the run at once: shrinking one would outlast the timeout.
    run(fc.string({ maxLength: 600, size: 'max' }), 5_000, { endOnFailure: true });
    expect(longest).toBeGreaterThan(parseExprLimits().maxExpressionLength);
  });

  it('random token sequences', { timeout: FUZZ_TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...TOKENS), { maxLength: 60 }), (tokens) => {
        return isPrimitiveResult(attempt(tokens.join(' '), env));
      }),
      FIXED,
    );
  });

  it('random unicode strings', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (source) =>
        isPrimitiveResult(attempt(source, env)),
      ),
      { ...FIXED, numRuns: 10_000 },
    );
  });
});

describe('determinism (design §2.5.4)', () => {
  const TOKENS = [
    '1',
    '2',
    'a',
    'b',
    'xs',
    '+',
    '-',
    '*',
    '(',
    ')',
    '<',
    '==',
    '&&',
    '||',
    'sum',
    'if',
    ',',
    'true',
  ];
  const env: ExprEnv = new Map<string, Value>([
    ['a', 3],
    ['b', null],
    ['xs', [1, 2, 3]],
  ]);

  it('the same input always gives the same output, including the same error', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...TOKENS), { maxLength: 30 }), (tokens) => {
        const source = tokens.join(' ');
        const first = attempt(source, env);
        const second = attempt(source, new Map(env));
        if (first instanceof ExprError) {
          return (
            second instanceof ExprError &&
            second.code === first.code &&
            second.position === first.position
          );
        }
        return JSON.stringify(first) === JSON.stringify(second);
      }),
      { seed: 7, numRuns: 5_000 },
    );
  });
});
