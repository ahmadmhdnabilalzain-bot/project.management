import { describe, expect, it } from 'vitest';
import {
  compileForm,
  parseExprLimits,
  parseFormLimits,
  validateAnswers,
  type ValidateContext,
} from '../src/index.js';
import { field, formWith, section, type JsonObject } from './support.js';

const ID_1 = '00000000-0000-4000-8000-000000000001';
const ID_2 = '00000000-0000-4000-8000-000000000002';
const NOW: ValidateContext['notFuture'] = {
  today: '2026-12-22',
  latestInstant: '2026-12-22T10:05:00.000Z',
};

const one = (definition: JsonObject) => compileForm(formWith(section('main', [definition])));

const codes = (
  definition: JsonObject,
  answer: unknown,
  mode: 'draft' | 'submit' = 'draft',
): string[] =>
  validateAnswers(one(definition), { a: answer }, { mode, notFuture: NOW }).issues.map(
    (found) => found.code,
  );

const stored = (definition: JsonObject, answer: unknown): unknown =>
  validateAnswers(one(definition), { a: answer }, { mode: 'draft', notFuture: NOW }).values['a'];

const choice = field('a', 'choice', {
  multiple: true,
  maxSelected: 2,
  minSelected: 2,
  options: ['x', 'y', 'z'].map((key) => ({ key, label: { en: key, ar: 'خ' } })),
});

describe('text answers', () => {
  const text = field('a', 'text', { maxLength: 5 });

  it('stores_text_trimmed_and_NFC_normalised', () => {
    expect(stored(text, '  é ')).toBe('é');
    expect(stored(text, '   ')).toBeUndefined();
  });

  it.each([
    ['not text', 7, 'FIELD_INVALID'],
    ['too long', 'abcdef', 'FIELD_TOO_LONG'],
    ['a bidirectional override', 'a‮b', 'BIDI_CONTROL'],
    ['a line break in one line', 'a\nb', 'FIELD_INVALID'],
    ['a lone surrogate', '\ud800', 'FIELD_INVALID'],
  ])('refuses %s', (_name, answer, code) => {
    expect(codes(text, answer)).toEqual([code]);
  });

  it('accepts_line_breaks_when_multiline_and_checks_identifiers', () => {
    expect(codes(field('a', 'text', { multiline: true }), 'a\nb')).toEqual([]);
    const identifier = field('a', 'text', { format: 'identifier' });
    expect(codes(identifier, 'PTW-01/2_a.b')).toEqual([]);
    expect(codes(identifier, 'PTW 01')).toEqual(['FIELD_INVALID']);
  });
});

describe('number, date and datetime answers', () => {
  const number = field('a', 'number', { scale: 2, min: '-1.5', max: '40' });

  it.each([
    ['a JSON number', 3, 'FIELD_INVALID'],
    ['an exponent', '1e3', 'FIELD_INVALID'],
    ['minus zero', '-0.00', 'FIELD_INVALID'],
    ['too many decimals', '1.234', 'FIELD_SCALE'],
    ['below the minimum', '-1.51', 'FIELD_OUT_OF_RANGE'],
    ['above the maximum', '40.01', 'FIELD_OUT_OF_RANGE'],
  ])('refuses %s', (_name, answer, code) => {
    expect(codes(number, answer)).toEqual([code]);
  });

  it('keeps_the_typed_precision_and_drops_leading_zeros', () => {
    expect(stored(number, '012.50')).toBe('12.50');
    expect(stored(number, '-0.50')).toBe('-0.50');
  });

  it('checks_civil_dates_and_the_future', () => {
    const date = field('a', 'date', { min: '2026-01-01', notFuture: true });
    expect(codes(date, '2026-12-22')).toEqual([]);
    expect(codes(date, '2026-02-30')).toEqual(['FIELD_INVALID']);
    expect(codes(date, '2025-12-31')).toEqual(['FIELD_OUT_OF_RANGE']);
    expect(codes(date, '2026-12-23')).toEqual(['FIELD_IN_FUTURE']);
  });

  it('checks_instants_and_skips_the_future_check_when_the_caller_has_no_clock', () => {
    const at = field('a', 'datetime', { notFuture: true });
    expect(codes(at, '2026-12-22T10:05:00.000Z')).toEqual([]);
    expect(codes(at, '2026-12-22T10:05:00.001Z')).toEqual(['FIELD_IN_FUTURE']);
    expect(codes(at, '2026-12-22 10:00')).toEqual(['FIELD_INVALID']);
    const client = validateAnswers(
      one(at),
      { a: '2030-01-01T00:00:00.000Z' },
      { mode: 'draft', notFuture: null },
    );
    expect(client.issues).toEqual([]);
  });
});

describe('choice, check, attachment, signature and location answers', () => {
  it('stores_a_multiple_choice_sorted_and_refuses_repeats_and_unknown_options', () => {
    expect(stored(choice, ['z', 'x'])).toEqual(['x', 'z']);
    expect(codes(choice, ['x', 'x'])).toEqual(['FIELD_INVALID']);
    expect(codes(choice, ['q'])).toEqual(['FIELD_OPTION_UNKNOWN']);
    expect(codes(choice, ['x', 'y', 'z'])).toEqual(['FIELD_SELECTION_COUNT']);
    expect(codes(choice, ['x'], 'draft')).toEqual([]);
    expect(codes(choice, ['x'], 'submit')).toEqual(['FIELD_SELECTION_COUNT']);
  });

  it('refuses_a_retired_option', () => {
    const retired = field('a', 'choice', {
      options: [{ key: 'old', label: { en: 'Old', ar: 'خ' }, retired: true }],
    });
    expect(codes(retired, 'old')).toEqual(['FIELD_OPTION_RETIRED']);
  });

  it('asks_for_the_note_of_a_failed_or_not_applicable_check_at_submit', () => {
    const check = field('a', 'check', {
      allowNa: true,
      naRequiresReason: true,
      note: 'required_on_fail',
      photos: { max: 1 },
    });
    expect(codes(check, { value: 'no' }, 'draft')).toEqual([]);
    expect(codes(check, { value: 'no' }, 'submit')).toEqual(['FIELD_NOTE_REQUIRED']);
    expect(codes(check, { value: 'na' }, 'submit')).toEqual(['FIELD_NOTE_REQUIRED']);
    expect(codes(check, { value: 'no', note: 'cracked' }, 'submit')).toEqual([]);
    expect(codes(check, { value: 'yes', photos: [ID_1, ID_2] })).toEqual([
      'FIELD_ATTACHMENT_COUNT',
    ]);
  });

  it('refuses_what_a_check_does_not_allow', () => {
    const plain = field('a', 'check');
    expect(codes(plain, { value: 'na' })).toEqual(['FIELD_NOT_ALLOWED']);
    expect(codes(plain, { value: 'yes', note: 'x' })).toEqual(['FIELD_NOT_ALLOWED']);
    expect(codes(plain, { value: 'yes', photos: [ID_1] })).toEqual(['FIELD_NOT_ALLOWED']);
    expect(codes(plain, { value: 'yes', colour: 'red' })).toEqual(['FIELD_UNKNOWN']);
  });

  it('checks_attachment_counts_signature_ids_and_pins', () => {
    const files = field('a', 'attachment', { min: 2, max: 2 });
    expect(codes(files, [ID_1], 'submit')).toEqual(['FIELD_ATTACHMENT_COUNT']);
    expect(codes(files, [ID_1, ID_1])).toEqual(['FIELD_INVALID']);
    const signature = field('a', 'signature', {
      methods: ['typed'],
      signerPermission: 'wir:inspect',
    });
    expect(codes(signature, { signatureEventId: ID_1 })).toEqual([]);
    expect(codes(signature, { signatureEventId: 'me' })).toEqual(['FIELD_INVALID']);
    const location = field('a', 'location');
    expect(codes(location, { lbsNodeId: ID_1 })).toEqual([]);
    expect(codes(location, { lbsNodeId: ID_1, drawingPinId: ID_2 })).toEqual(['FIELD_NOT_ALLOWED']);
  });
});

describe('the answers document', () => {
  const form = compileForm(
    formWith(
      section(
        'main',
        [
          field('kind', 'text', { required: true }),
          field('note', 'text', { visibleWhen: "kind == 'other'" }),
          field('copy', 'computed', { result: 'text', expr: "coalesce(kind, '-')" }),
          field('help', 'info'),
        ],
        { rules: [{ expr: "coalesce(kind, '') != 'bad'", message: { en: 'No', ar: 'لا' } }] },
      ),
      section('rows', [field('name', 'text', { required: true })], {
        repeat: { min: 1, max: 2 },
      }),
    ),
  );
  const validate = (values: unknown, mode: 'draft' | 'submit' = 'draft') =>
    validateAnswers(form, values, { mode, notFuture: null });

  it('saves_a_partial_draft_and_replaces_a_client_computed_value', () => {
    const result = validate({ kind: 'x', copy: 'forged' });
    expect(result).toMatchObject({ ok: true, values: { kind: 'x', copy: 'x' } });
  });

  it('enforces_required_fields_rows_and_rules_at_submit', () => {
    expect(validate({}, 'submit').issues).toEqual([
      { code: 'FIELD_REQUIRED', path: ['values', 'kind'], params: {} },
      { code: 'ROWS_TOO_FEW', path: ['values', 'rows'], params: { limit: 1 } },
    ]);
    const failed = validate({ kind: 'bad', rows: [{ rowId: ID_1 }] }, 'submit');
    expect(failed.issues.map((found) => [found.code, found.path])).toEqual([
      ['FIELD_REQUIRED', ['values', 'rows', ID_1, 'name']],
      ['RULE_FAILED', ['values', 'main']],
    ]);
    expect(failed.issues[1]?.message).toEqual({ en: 'No', ar: 'لا' });
  });

  it('runs_a_rule_on_a_draft_only_when_its_data_is_there', () => {
    expect(validate({}).issues).toEqual([]);
    expect(validate({ kind: 'bad' }).issues.map((found) => found.code)).toEqual(['RULE_FAILED']);
  });

  it('refuses_a_value_for_a_hidden_field_and_leaves_it_out_of_the_values', () => {
    const result = validate({ kind: 'x', note: 'n' });
    expect(result.issues).toEqual([{ code: 'FIELD_HIDDEN', path: ['values', 'note'], params: {} }]);
    expect(result.values).not.toHaveProperty('note');
    expect(result.ok).toBe(false);
  });

  it.each(['ghost', '__proto__', 'constructor', 'help'])('refuses the unknown key %s', (key) => {
    const values: unknown = JSON.parse(`{"${key}": "x"}`);
    expect(validate(values).issues.map((found) => found.code)).toEqual(['FIELD_UNKNOWN']);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('checks_row_ids_row_keys_and_the_row_limit', () => {
    const rows = (list: unknown) => validate({ rows: list }).issues.map((found) => found.code);
    expect(rows([{ rowId: 'one' }])).toEqual(['FIELD_INVALID']);
    expect(rows([{ rowId: ID_1 }, { rowId: ID_1 }])).toEqual(['ROW_ID_DUPLICATE']);
    expect(rows([{ rowId: ID_1, ghost: 1 }])).toEqual(['FIELD_UNKNOWN']);
    expect(rows([{ rowId: ID_1 }, { rowId: ID_2 }, { rowId: ID_1 }])).toContain('ROWS_TOO_MANY');
  });

  it('caps_the_attachments_of_one_submission_over_all_fields_and_photos', () => {
    const capped = compileForm(
      formWith(
        section('main', [
          field('files', 'attachment'),
          field('item', 'check', { photos: { max: 3 } }),
        ]),
      ),
      { limits: parseFormLimits({ maxSubmissionAttachments: 2 }) },
    );
    const run = (values: unknown) =>
      validateAnswers(capped, values, { mode: 'draft', notFuture: null }).issues;
    expect(run({ files: [ID_1], item: { value: 'yes', photos: [ID_2] } })).toEqual([]);
    expect(run({ files: [ID_1, ID_2], item: { value: 'yes', photos: [ID_1] } })).toEqual([
      { code: 'FIELD_ATTACHMENT_COUNT', path: ['values'], params: { limit: 2 } },
    ]);
  });

  it.each([null, [], 'text', 3])('refuses %s as an answers document', (values) => {
    expect(validate(values).issues).toEqual([
      { code: 'FIELD_INVALID', path: ['values'], params: {} },
    ]);
  });

  it('refuses_a_document_over_the_size_limit_before_reading_it', () => {
    const huge = { kind: 'x'.repeat(600 * 1024) };
    expect(validate(huge).issues.map((found) => found.code)).toEqual(['ANSWERS_TOO_LARGE']);
  });
});

describe('the ceiling of one pass', () => {
  it('reports_the_budget_alone_and_judges_nothing_it_did_not_evaluate', () => {
    const form = compileForm(
      formWith(
        section('main', [
          field('a', 'number'),
          field('b', 'computed', { result: 'number', expr: 'a + a + a + a' }),
          field('c', 'text', { visibleWhen: 'b > 0' }),
          field('d', 'text', { required: true }),
        ]),
      ),
      { exprLimits: parseExprLimits({ maxPassSteps: 3 }) },
    );
    const result = validateAnswers(form, { a: '1', c: 'x' }, { mode: 'submit', notFuture: null });
    expect(result.issues).toEqual([
      { code: 'FIELD_EXPRESSION', path: ['values', 'b'], params: { exprCode: 'EXPR_BUDGET' } },
    ]);
    expect(result.ok).toBe(false);
  });
});

describe('identifiers', () => {
  const LOWER = '0000000a-000b-400c-800d-00000000000e';
  const UPPER = LOWER.toUpperCase();
  const form = compileForm(
    formWith(
      section('main', [
        field('files', 'attachment'),
        field('where', 'location', { allowPin: true }),
        field('sign', 'signature', { methods: ['typed'], signerPermission: 'wir:inspect' }),
      ]),
      section('rows', [field('name', 'text')], { repeat: { min: 0, max: 5 } }),
    ),
  );
  const run = (values: unknown) =>
    validateAnswers(form, values, { mode: 'draft', notFuture: null });

  it('are_one_identifier_in_any_letter_case', () => {
    expect(run({ files: [LOWER, UPPER] }).issues.map((found) => found.code)).toEqual([
      'FIELD_INVALID',
    ]);
    expect(run({ rows: [{ rowId: LOWER }, { rowId: UPPER }] }).issues).toEqual([
      { code: 'ROW_ID_DUPLICATE', path: ['values', 'rows', LOWER], params: {} },
    ]);
  });

  it('are_stored_in_lower_case', () => {
    const result = run({
      files: [UPPER],
      where: { lbsNodeId: UPPER, drawingPinId: UPPER },
      sign: { signatureEventId: UPPER },
      rows: [{ rowId: UPPER }],
    });
    expect(result.values).toEqual({
      files: [LOWER],
      where: { lbsNodeId: LOWER, drawingPinId: LOWER },
      sign: { signatureEventId: LOWER },
      rows: [{ rowId: LOWER }],
    });
  });
});
