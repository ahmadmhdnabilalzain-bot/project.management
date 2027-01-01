import { describe, expect, it } from 'vitest';
import { readWeekly } from './weekly.js';

const scopes = [
  { id: 'root', code: '' },
  { id: 'sub', code: 'SUB' },
];

const read = (lines: string[]) =>
  readWeekly(
    new TextEncoder().encode(['scopeCode,weekEnding,plannedPct', ...lines].join('\n')),
    scopes,
  );

/** The weekly baseline of WE-13. */
const WHOLE = [',2026-03-06,15.00', ',2026-03-13,30.00', ',2026-03-20,65.00', ',2026-03-27,100.00'];

describe('readWeekly', () => {
  it('gives a point per scope and week, in ppm, whatever the order of the rows', () => {
    const plan = read(['sub,2026-03-13,100', 'sub,2026-03-06,40.5', ...WHOLE]);

    expect(plan.errors).toEqual([]);
    expect(plan.points.filter((point) => point.scopeNodeId === 'sub')).toEqual([
      { scopeNodeId: 'sub', weekEnding: '2026-03-06', plannedPpm: 405_000 },
      { scopeNodeId: 'sub', weekEnding: '2026-03-13', plannedPpm: 1_000_000 },
    ]);
    expect(plan.points).toHaveLength(6);
  });

  it.each([
    ['a curve that falls', [',2026-03-06,50', ',2026-03-13,40', ',2026-03-20,100'], 'FALLS'],
    ['a curve that does not end at 100', [',2026-03-06,50', ',2026-03-13,99.99'], 'NOT_COMPLETE'],
    ['a gap between weeks', [',2026-03-06,50', ',2026-03-20,100'], 'WEEK_GAP'],
    ['a week twice', [',2026-03-06,50', ',2026-03-06,100'], 'WEEK_GAP'],
    ['an unknown scope', ['a1,2026-03-06,100'], 'SCOPE_UNKNOWN'],
    ['a week that is no date', [',06/03/2026,100'], 'DATE_INVALID'],
    ['more than 100', [',2026-03-06,100.01'], 'NUMBER_INVALID'],
    ['no percentage', [',2026-03-06,'], 'REQUIRED'],
  ])('refuses %s', (_name, lines, code) => {
    expect(read(lines).errors.map((error) => error.code)).toContain(code);
  });

  it('refuses more than 520 weeks of one scope', () => {
    const start = Date.parse('2026-01-02T00:00:00Z');
    const lines = Array.from({ length: 521 }, (_unused, week) => {
      const date = new Date(start + week * 7 * 86_400_000).toISOString().slice(0, 10);
      return `,${date},${week === 520 ? '100' : '1'}`;
    });

    expect(read(lines).errors.map((error) => error.code)).toContain('TOO_MANY_WEEKS');
  });
});
