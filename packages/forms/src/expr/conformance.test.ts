import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  evaluate,
  ExprError,
  parse,
  parseExprLimits,
  type ExprLimits,
  type Value,
} from './index.js';

interface Vector {
  readonly id: string;
  readonly expr: string;
  readonly fields?: Record<string, Value>;
  readonly limits?: Partial<ExprLimits>;
  readonly expect: { readonly value: Value } | { readonly error: string };
  readonly note?: string;
}

const file = JSON.parse(
  readFileSync(new URL('../../vectors/expressions.json', import.meta.url), 'utf8'),
) as { readonly version: number; readonly vectors: readonly Vector[] };

function run(vector: Vector): Value {
  const limits = parseExprLimits(vector.limits);
  const env = new Map(Object.entries(vector.fields ?? {}));
  return evaluate(parse(vector.expr, limits), env, { limits });
}

describe('expression conformance vectors (design §3.4)', () => {
  it('is version 1 and has unique ids', () => {
    expect(file.version).toBe(1);
    const ids = file.vectors.map((vector) => vector.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(file.vectors)('$id', (vector) => {
    if ('error' in vector.expect) {
      const wanted = vector.expect.error;
      let thrown: unknown;
      try {
        run(vector);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(ExprError);
      expect((thrown as ExprError).code).toBe(wanted);
      return;
    }
    expect(run(vector)).toEqual(vector.expect.value);
  });
});
