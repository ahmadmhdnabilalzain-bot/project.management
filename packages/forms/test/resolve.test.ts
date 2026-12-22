import { describe, expect, it } from 'vitest';
import { compileForm, parseExprLimits, resolveForm } from '../src/index.js';
import { field, formWith, section, type JsonObject } from './support.js';

const ROW_1 = '00000000-0000-4000-8000-000000000001';
const ROW_2 = '00000000-0000-4000-8000-000000000002';

const laps = formWith(
  section('main', [
    field('kind', 'text'),
    field('note', 'text', { visibleWhen: "kind == 'other'", requiredWhen: "kind == 'other'" }),
  ]),
  section(
    'rows',
    [
      field('length', 'number'),
      field('spare', 'number'),
      field('doubled', 'computed', { result: 'number', scale: 2, expr: 'length * 2' }),
    ],
    { repeat: { min: 0, max: 5 } },
  ),
  section('totals', [field('total', 'computed', { result: 'number', expr: 'sum(rows.doubled)' })]),
  section('extra', [field('reason', 'text')], { visibleWhen: 'total > 100' }),
);

const run = (values: JsonObject) => resolveForm(compileForm(laps), values);

describe('resolveForm', () => {
  it('computes_row_values_then_the_total_over_them', () => {
    const result = run({
      rows: [
        { rowId: ROW_1, length: '10.5' },
        { rowId: ROW_2, length: '4' },
      ],
    });
    expect(result.computed.get(`rows.${ROW_1}.doubled`)).toBe('21.00');
    expect(result.computed.get(`rows.${ROW_2}.doubled`)).toBe('8.00');
    expect(result.computed.get('total')).toBe('29');
    expect(result.issues).toEqual([]);
  });

  it('shows_and_requires_a_field_only_when_its_condition_holds', () => {
    expect(run({ kind: 'other' }).required.has('note')).toBe(true);
    expect(run({ kind: 'other' }).visible.has('note')).toBe(true);
    expect(run({ kind: 'plain' }).visible.has('note')).toBe(false);
  });

  it('hides_every_field_of_a_hidden_section', () => {
    expect(run({}).visible.has('reason')).toBe(false);
    expect(run({ rows: [{ rowId: ROW_1, length: '60' }] }).visible.has('reason')).toBe(true);
  });

  it('treats_the_value_of_a_hidden_field_as_unanswered', () => {
    const chain = formWith(
      section('main', [
        field('gate', 'text'),
        field('hidden', 'number', { visibleWhen: "gate == 'open'" }),
        field('seen', 'computed', { result: 'number', expr: 'coalesce(hidden, 0)' }),
      ]),
    );
    const result = resolveForm(compileForm(chain), { gate: 'shut', hidden: '7' });
    expect(result.computed.get('seen')).toBe('0');
  });

  it('reports_an_expression_that_fails_at_run_time_with_its_path', () => {
    const form = formWith(
      section('main', [
        field('days', 'number'),
        field('due', 'computed', { result: 'date', expr: "add_days('2026-01-01', days)" }),
      ]),
    );
    const result = resolveForm(compileForm(form), { days: '999999999' });
    expect(result.issues).toEqual([
      { code: 'FIELD_EXPRESSION', path: ['values', 'due'], params: { exprCode: 'EXPR_RANGE' } },
    ]);
    expect(result.computed.has('due')).toBe(false);
  });

  it('stops_at_the_ceiling_of_one_resolve_pass_with_one_issue', () => {
    const exprLimits = parseExprLimits({ maxPassSteps: 5 });
    const result = resolveForm(compileForm(laps, { exprLimits }), {
      rows: [
        { rowId: ROW_1, length: '1' },
        { rowId: ROW_2, length: '2' },
      ],
    });
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.params).toEqual({ exprCode: 'EXPR_BUDGET' });
  });
});

describe('computed text', () => {
  it('is_stored_in_NFC', () => {
    const form = formWith(
      section('main', [
        field('letter', 'text'),
        field('joined', 'computed', { result: 'text', expr: "letter + '\u0301'" }),
      ]),
    );
    expect(resolveForm(compileForm(form), { letter: 'e' }).computed.get('joined')).toBe('\u00e9');
  });
});
