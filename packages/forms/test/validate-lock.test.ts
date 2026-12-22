import { describe, expect, it } from 'vitest';
import { compileForm, lintDefinition, LINT_CODES, validateAnswers } from '../src/index.js';
import { field, formWith, OPTIONS, section } from './support.js';

const ID = '00000000-0000-4000-8000-000000000001';
const signature = (key: string) =>
  field(key, 'signature', {
    methods: ['typed'],
    signerPermission: 'wir:inspect',
    required: true,
  });

describe('lock mode (design §2.4.5): submit without the signature fields', () => {
  const form = compileForm(
    formWith(
      section('main', [field('a', 'text', { required: true }), signature('sign')]),
      section('rows', [signature('row_sign'), field('n', 'text')], {
        repeat: { min: 1, max: 3 },
      }),
    ),
  );
  const lock = (values: unknown) =>
    validateAnswers(form, values, { mode: 'lock', notFuture: null });

  it('does_not_ask_for_a_signature', () => {
    expect(lock({ a: 'x', rows: [{ rowId: ID }] })).toMatchObject({ ok: true });
  });

  it('keeps_signatures_out_of_the_values', () => {
    const signed = { signatureEventId: ID };
    const result = lock({ a: 'x', sign: signed, rows: [{ rowId: ID, row_sign: signed, n: 'y' }] });
    expect(result.values).toEqual({ a: 'x', rows: [{ rowId: ID, n: 'y' }] });
    expect(result.ok).toBe(true);
  });

  it('is_as_strict_as_submit_for_everything_else', () => {
    expect(lock({}).issues.map((found) => found.code)).toEqual(['FIELD_REQUIRED', 'ROWS_TOO_FEW']);
  });
});

describe('expressions may not read a signature', () => {
  it.each([
    ['visibleWhen', { visibleWhen: 'is_answered(sign)' }],
    ['requiredWhen', { requiredWhen: 'is_answered(sign)' }],
  ])('in %s, for the lint and for compile', (_name, condition) => {
    const form = formWith(
      section('main', [
        field('sign', 'signature', { methods: ['typed'], signerPermission: 'wir:inspect' }),
        field('a', 'text', condition),
      ]),
    );
    expect(lintDefinition(form, OPTIONS).issues.map((found) => found.code)).toEqual([
      LINT_CODES.expressionReadsSignature,
    ]);
    expect(() => compileForm(form)).toThrow(LINT_CODES.expressionReadsSignature);
  });
});
