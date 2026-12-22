import { describe, expect, it } from 'vitest';
import { compileForm, parseExprLimits, parseFormLimits, validateAnswers } from '../src/index.js';
import { field, formWith, section } from './support.js';

const rowId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => ({ rowId: rowId(from + i) }));
const DRAFT = { mode: 'draft', notFuture: null } as const;
const SUBMIT = { mode: 'submit', notFuture: null } as const;

describe('bounded work and output', () => {
  it('charges_the_data_check_of_a_draft_rule_to_the_pass_budget', () => {
    const form = compileForm(
      formWith(
        section('rows', [field('n', 'number')], {
          repeat: { min: 0, max: 50 },
          rules: [{ expr: 'sum(rows.n) > 0', message: { en: 'No', ar: 'لا' } }],
        }),
      ),
      { exprLimits: parseExprLimits({ maxPassSteps: 500 }) },
    );
    // No row is answered, so every row skips the rule: only the scan for its data costs steps.
    expect(validateAnswers(form, { rows: rows(50) }, DRAFT).issues).toEqual([
      expect.objectContaining({ code: 'FIELD_EXPRESSION', params: { exprCode: 'EXPR_BUDGET' } }),
    ]);
  });

  it('reports_at_most_maxIssues_and_says_that_there_are_more', () => {
    const form = compileForm(
      formWith(
        section('rows', [field('n', 'number', { required: true })], {
          repeat: { min: 0, max: 50 },
        }),
      ),
      { limits: parseFormLimits({ maxIssues: 3 }) },
    );
    const { issues, ok } = validateAnswers(form, { rows: rows(50) }, SUBMIT);
    expect(ok).toBe(false);
    expect(issues.map((found) => found.code)).toEqual([
      'FIELD_REQUIRED',
      'FIELD_REQUIRED',
      'FIELD_REQUIRED',
      'ISSUES_TRUNCATED',
    ]);
    expect(issues.at(-1)).toEqual({
      code: 'ISSUES_TRUNCATED',
      path: ['values'],
      params: { limit: 3 },
    });
    expect(validateAnswers(form, { rows: rows(3) }, SUBMIT).issues).toHaveLength(3);
  });
});

describe('limits and ownership across sections', () => {
  const two = compileForm(
    formWith(
      section('first', [field('a', 'text')], { repeat: { min: 0, max: 5 } }),
      section('second', [field('b', 'text')], { repeat: { min: 0, max: 5 } }),
    ),
    { limits: parseFormLimits({ maxSubmissionRows: 4 }) },
  );

  it('counts_the_rows_of_all_sections_against_one_total', () => {
    expect(validateAnswers(two, { first: rows(2), second: rows(2, 10) }, DRAFT).issues).toEqual([]);
    expect(validateAnswers(two, { first: rows(3), second: rows(2, 10) }, DRAFT).issues).toEqual([
      { code: 'ROWS_TOO_MANY', path: ['values', 'second'], params: { limit: 4 } },
    ]);
  });

  it('refuses_the_field_of_another_section_inside_a_row', () => {
    const result = validateAnswers(two, { first: [{ rowId: rowId(1), b: 'x' }] }, DRAFT);
    expect(result.issues.map((found) => [found.code, found.path])).toEqual([
      ['FIELD_UNKNOWN', ['values', 'first', rowId(1), 'b']],
    ]);
  });

  it('skips_a_draft_rule_that_would_fail_only_for_lack_of_data', () => {
    const form = compileForm(
      formWith(
        section('main', [field('kind', 'text')], {
          rules: [{ expr: "kind == 'good'", message: { en: 'No', ar: 'لا' } }],
        }),
      ),
    );
    expect(validateAnswers(form, {}, DRAFT).issues).toEqual([]);
    expect(validateAnswers(form, {}, SUBMIT).issues.map((found) => found.code)).toEqual([
      'RULE_FAILED',
    ]);
  });
});
