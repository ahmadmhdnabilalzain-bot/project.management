import { describe, expect, it } from 'vitest';
import {
  assertDefinition,
  DEFAULT_FORM_LIMITS,
  FORM_DEFINITION_INVALID,
  FormDefinitionError,
  LINT_CODES,
  lintDefinition,
  parseFormLimits,
} from '../src/index.js';
import { DEFINITION_CASES } from './lint.cases.js';
import { HOST_CASES, hostList, ROW_HOST_OPTIONS } from './lint.cases.host.js';
import { WIRING_CASES } from './lint.cases.wiring.js';
import { fieldOf, OPTIONS, sectionOf, validJson, type JsonObject } from './support.js';

const codesOf = (input: unknown, options = OPTIONS): string[] =>
  lintDefinition(input, options).issues.map((found) => found.code);

const LINT_CASES = [...DEFINITION_CASES, ...WIRING_CASES, ...HOST_CASES];

describe('publish-time lint (design §2.6)', () => {
  it('accepts the golden valid definition and returns it typed', () => {
    const result = lintDefinition(validJson(), OPTIONS);
    expect(result.issues).toEqual([]);
    expect(result.ok && result.definition.key).toBe('quality.wir.rebar');
  });

  it('has a case for every lint code, so no rule goes untested', () => {
    const covered = new Set(LINT_CASES.map((lintCase) => lintCase.code));
    const missing = Object.values(LINT_CODES).filter((code) => !covered.has(code));
    expect(missing).toEqual([]);
  });

  describe.each(LINT_CASES)('$code', ({ code, name, build, path }) => {
    it(`reports it for ${name}, and only it`, () => {
      const { input, options } = build();
      const result = lintDefinition(input, options ?? OPTIONS);
      expect(result.ok).toBe(false);
      expect(result.issues.map((found) => found.code)).toEqual([code]);
      if (path !== undefined) expect(result.issues[0]?.path).toEqual(path);
    });
  });

  it('accepts a list of checks for a host that holds rows', () => {
    expect(codesOf(hostList(), ROW_HOST_OPTIONS)).toEqual([]);
  });

  it('is deterministic: the same input and options give the same issues in the same order', () => {
    const input = validJson();
    fieldOf(input, 'bar_dia_mm').unit = 'furlong';
    fieldOf(input, 'overall_result').sensitivity = 'S3';
    expect(lintDefinition(input, OPTIONS)).toEqual(lintDefinition(structuredClone(input), OPTIONS));
  });

  it('reports every problem at once, not just the first', () => {
    const input = validJson();
    fieldOf(input, 'bar_dia_mm').unit = 'furlong';
    fieldOf(input, 'location').sensitivity = 'S4';
    expect(codesOf(input)).toEqual([LINT_CODES.sensitivityNotAllowed, LINT_CODES.unitUnknown]);
  });

  it('wraps a failing definition in a FormDefinitionError carrying the problem code', () => {
    const input = validJson();
    input.schema = 9;
    expect(() => assertDefinition(input, OPTIONS)).toThrow(FormDefinitionError);
    try {
      assertDefinition(input, OPTIONS);
    } catch (error) {
      expect((error as FormDefinitionError).code).toBe(FORM_DEFINITION_INVALID);
    }
  });

  it.each([null, 42, 'text', [], undefined])('rejects %s as not a definition', (input) => {
    expect(lintDefinition(input, OPTIONS).ok).toBe(false);
  });

  it('rejects data that is not JSON (cyclic)', () => {
    const cyclic: JsonObject = {};
    cyclic.self = cyclic;
    expect(codesOf(cyclic)).toEqual([LINT_CODES.schemaInvalid]);
  });

  it('allows money-named fields and money units on a contract form', () => {
    const input = validJson();
    input.commercialScope = 'contract';
    fieldOf(input, 'bar_dia_mm').unit = 'aed';
    (sectionOf(input, 'general').fields as JsonObject[]).push({
      key: 'unit_price',
      type: 'text',
      label: { en: 'Price', ar: 'السعر' },
    });
    expect(codesOf(input)).toEqual([]);
  });

  it('finds money in the Arabic label as well as the English one', () => {
    const input = validJson();
    (sectionOf(input, 'general').fields as JsonObject[]).push({
      key: 'reference',
      type: 'text',
      label: { en: 'Reference', ar: 'المبلغ الإجمالي' },
    });
    expect(codesOf(input)).toEqual([LINT_CODES.moneyNamedField]);
  });

  it('matches whole words only: "incremental" is not "cost"', () => {
    const input = validJson();
    (sectionOf(input, 'general').fields as JsonObject[]).push({
      key: 'incremental_check',
      type: 'text',
      label: { en: 'Costume check', ar: 'فحص' },
    });
    expect(codesOf(input)).toEqual([]);
  });

  it('accepts a date-shaped text literal for a computed date field', () => {
    const input = validJson();
    (sectionOf(input, 'result').fields as JsonObject[]).push({
      key: 'due_date',
      type: 'computed',
      result: 'date',
      expr: "add_days('2026-01-31', 30)",
      label: { en: 'Due', ar: 'الاستحقاق' },
    });
    expect(codesOf(input)).toEqual([]);
  });
});

describe('limits (design §2.7): at the limit passes, one past fails', () => {
  const text = (length: number): { en: string; ar: string } => ({
    en: 'x'.repeat(length),
    ar: 'ي'.repeat(length),
  });

  it('label length', () => {
    const ok = validJson();
    ok.title = text(DEFAULT_FORM_LIMITS.maxLabelLength);
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    over.title = text(DEFAULT_FORM_LIMITS.maxLabelLength + 1);
    expect(codesOf(over)).toEqual([LINT_CODES.limitExceeded, LINT_CODES.limitExceeded]);
  });

  it('help length', () => {
    const ok = validJson();
    fieldOf(ok, 'location').help = text(1_000);
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    fieldOf(over, 'location').help = text(1_001);
    expect(codesOf(over)).toContain(LINT_CODES.limitExceeded);
  });

  it('rule message length', () => {
    const rule = (length: number): JsonObject => ({ expr: 'true', message: text(length) });
    const ok = validJson();
    sectionOf(ok, 'result').rules = [rule(300)];
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    sectionOf(over, 'result').rules = [rule(301)];
    expect(codesOf(over)).toContain(LINT_CODES.limitExceeded);
  });

  it('options per choice', () => {
    const options = (count: number): JsonObject[] =>
      Array.from({ length: count }, (_, index) => ({
        key: `o${String(index)}`,
        label: { en: 'Option', ar: 'خيار' },
      }));
    const ok = validJson();
    fieldOf(ok, 'overall_result').options = options(100);
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    fieldOf(over, 'overall_result').options = options(101);
    expect(codesOf(over)).toEqual([LINT_CODES.limitExceeded]);
  });

  it('sections', () => {
    const sections = (count: number): JsonObject[] =>
      Array.from({ length: count }, (_, index) => ({
        key: `s${String(index)}`,
        title: { en: 'S', ar: 'ق' },
        fields: [{ key: `f${String(index)}`, type: 'info', label: { en: 'I', ar: 'م' } }],
      }));
    const ok = validJson();
    ok.sections = sections(50);
    ok.facts = [];
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    over.sections = sections(51);
    over.facts = [];
    expect(codesOf(over)).toEqual([LINT_CODES.limitExceeded]);
  });

  it('fields in total', () => {
    const fields = (count: number): JsonObject[] =>
      Array.from({ length: count }, (_, index) => ({
        key: `f${String(index)}`,
        type: 'info',
        label: { en: 'I', ar: 'م' },
      }));
    const build = (count: number): JsonObject => {
      const input = validJson();
      input.sections = [{ key: 'all', title: { en: 'All', ar: 'الكل' }, fields: fields(count) }];
      input.facts = [];
      return input;
    };
    expect(codesOf(build(500))).toEqual([]);
    expect(codesOf(build(501))).toEqual([LINT_CODES.limitExceeded]);
  });

  it('repeat rows', () => {
    const ok = validJson();
    (sectionOf(ok, 'lap_tests').repeat as JsonObject).max = 200;
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    (sectionOf(over, 'lap_tests').repeat as JsonObject).max = 201;
    expect(codesOf(over)).toEqual([LINT_CODES.limitExceeded]);
  });

  it('facts', () => {
    const build = (count: number): JsonObject => {
      const input = validJson();
      const fields = Array.from({ length: count }, (_, index) => ({
        key: `n${String(index)}`,
        type: 'number',
        fact: true,
        label: { en: 'N', ar: 'ع' },
      }));
      input.sections = [{ key: 'all', title: { en: 'All', ar: 'الكل' }, fields }];
      input.facts = fields.map((field) => field.key);
      return input;
    };
    expect(codesOf(build(20))).toEqual([]);
    expect(codesOf(build(21))).toEqual([LINT_CODES.limitExceeded]);
  });

  it('document size in bytes', () => {
    const limits = parseFormLimits({ maxDocumentBytes: JSON.stringify(validJson()).length * 2 });
    expect(lintDefinition(validJson(), { ...OPTIONS, limits }).ok).toBe(true);
    const padded = validJson();
    padded.title = { en: 'x'.repeat(200), ar: 'ي'.repeat(200) };
    const tight = parseFormLimits({ maxDocumentBytes: JSON.stringify(validJson()).length });
    expect(codesOf(padded, { ...OPTIONS, limits: tight })).toEqual([LINT_CODES.limitExceeded]);
  });

  it('configured limits replace the defaults', () => {
    const limits = parseFormLimits({ maxSections: 2 });
    expect(codesOf(validJson(), { ...OPTIONS, limits })).toEqual([LINT_CODES.limitExceeded]);
  });

  it('text field maxLength', () => {
    const ok = validJson();
    fieldOf(ok, 'member_ref').maxLength = 10_000;
    expect(codesOf(ok)).toEqual([]);
    const over = validJson();
    fieldOf(over, 'member_ref').maxLength = 10_001;
    expect(codesOf(over)).toEqual([LINT_CODES.limitExceeded]);
  });
});
