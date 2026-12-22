import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileForm, validateAnswers, type ValidateContext } from '../src/index.js';

interface Vector {
  readonly name: string;
  readonly definition: string;
  readonly mode: 'draft' | 'submit';
  readonly values: unknown;
  readonly expect: {
    readonly values: unknown;
    readonly issues: readonly { readonly code: string; readonly path: readonly unknown[] }[];
  };
}

/** The same file runs in the API, the web and (R2) the mobile suites (design §3.4). */
const file = JSON.parse(
  readFileSync(new URL('../vectors/forms.json', import.meta.url), 'utf8'),
) as {
  notFuture: ValidateContext['notFuture'];
  definitions: Record<string, unknown>;
  cases: Vector[];
};

describe('shared conformance vectors', () => {
  it.each(file.cases)('$name', (vector) => {
    const result = validateAnswers(
      compileForm(file.definitions[vector.definition]),
      vector.values,
      { mode: vector.mode, notFuture: file.notFuture },
    );
    expect(result.values).toEqual(vector.expect.values);
    expect(result.issues.map(({ code, path }) => ({ code, path }))).toEqual(vector.expect.issues);
    expect(result.ok).toBe(vector.expect.issues.length === 0);
  });
});

describe('resolve is stable', () => {
  it.each(file.cases.filter((vector) => vector.expect.issues.length === 0))(
    'validating the result of "$name" again changes nothing',
    (vector) => {
      const compiled = compileForm(file.definitions[vector.definition]);
      const context = { mode: vector.mode, notFuture: file.notFuture };
      const first = validateAnswers(compiled, vector.values, context);
      expect(validateAnswers(compiled, first.values, context)).toEqual(first);
    },
  );
});
