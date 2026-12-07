import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineEventContract } from './contract.js';
import { findContractViolations } from './contract-rules.js';

const S0 = { sensitivity: 'S0' } as const;

const ruleAt = (fields: z.ZodRawShape): { rule: string; path: string }[] =>
  findContractViolations(
    defineEventContract({
      type: 'sample.changed.v1',
      aggregateType: 'sample',
      payload: z.strictObject({ record_id: z.uuid().meta(S0), ...fields }),
    }),
  ).map(({ rule, path }) => ({ rule, path }));

const rulesOf = (fields: z.ZodRawShape): string[] =>
  ruleAt(fields).map((violation) => violation.rule);

describe('contract rules recurse into every schema shape', () => {
  it('finds an unbounded string inside an array', () => {
    expect(ruleAt({ notes: z.array(z.string()).meta(S0) })).toContainEqual({
      rule: 'unbounded-string',
      path: 'notes[]',
    });
  });

  it('finds an unbounded string inside a union member', () => {
    expect(ruleAt({ note: z.union([z.string(), z.null()]).meta(S0) })).toContainEqual({
      rule: 'unbounded-string',
      path: 'note|0',
    });
  });

  it('finds an unbounded string as a record value', () => {
    expect(ruleAt({ tags: z.record(z.string().max(8), z.string()).meta(S0) })).toContainEqual({
      rule: 'unbounded-string',
      path: 'tags{value}',
    });
  });

  it('finds a denied field name nested inside a union member', () => {
    const member = z.strictObject({ phone: z.enum(['x']).meta(S0) });

    expect(ruleAt({ contact: z.union([member, z.null()]).meta(S0) })).toContainEqual({
      rule: 'denied-field-name',
      path: 'contact|0.phone',
    });
  });

  it('finds an unbounded string inside a discriminated union', () => {
    const union = z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('a').meta(S0), text: z.string().meta(S0) }),
    ]);

    expect(ruleAt({ choice: union.meta(S0) })).toContainEqual({
      rule: 'unbounded-string',
      path: 'choice|0.text',
    });
  });

  it.each([
    ['an intersection', z.intersection(z.strictObject({}), z.string())],
    ['a tuple', z.tuple([z.string()])],
    ['an optional array of nullable', z.array(z.string().nullable()).optional()],
    ['a pipe', z.string().pipe(z.string().max(5))],
    ['a lazy schema', z.lazy(() => z.string())],
    ['a default', z.string().default('x')],
  ])('finds an unbounded string through %s', (_label, schema) => {
    expect(rulesOf({ field: schema.meta(S0) })).toContain('unbounded-string');
  });

  it('applies the nested strictness and sensitivity rules inside arrays', () => {
    const rules = rulesOf({ rows: z.array(z.object({ code: z.enum(['a']) })).meta(S0) });

    expect(rules).toEqual(expect.arrayContaining(['payload-not-strict', 'missing-sensitivity']));
  });

  it.each([
    ['z.any()', z.any()],
    ['z.unknown()', z.unknown()],
    ['z.array(z.unknown())', z.array(z.unknown())],
    ['z.record(z.string().max(4), z.any())', z.record(z.string().max(4), z.any())],
    ['z.custom()', z.custom<string>(() => true)],
    ['a template-literal string', z.templateLiteral(['id-', z.string().max(8)])],
  ])('rejects %s outright', (_label, schema) => {
    expect(rulesOf({ blob: schema.meta(S0) })).toContain('unconstrained-type');
  });

  it.each([
    'salary',
    'mobile',
    'emirates_id',
    'passport_no',
    'wage',
    'phone',
    'iban',
    'phonenumber',
    'mobileno',
    'emailaddress',
    'passportno',
    'ibancode',
    'workerPhoneNumber',
  ])('rejects the personal-data name %s', (name) => {
    expect(rulesOf({ [name]: z.enum(['x']).meta(S0) })).toContain('denied-field-name');
  });

  it('accepts bounded shapes of every kind', () => {
    const clean = ruleAt({
      codes: z.array(z.string().max(8)).max(10).meta(S0),
      either: z.union([z.enum(['a']), z.null()]).meta(S0),
      by_code: z.record(z.string().max(8), z.number().int()).meta(S0),
    });

    expect(clean).toEqual([]);
  });
});
