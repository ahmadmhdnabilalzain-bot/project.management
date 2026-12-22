import { describe, expect, it } from 'vitest';
import {
  defaultPattern,
  formatPattern,
  parseNumberPattern,
  PATTERN_PROBLEMS,
  scopeKeyOf,
  SEQUENCE_SCOPES,
} from './number-pattern.js';

const values = {
  projectCode: 'AZR',
  originatorCode: 'MEC',
  disciplineCode: 'STR',
  typeCode: 'DWG',
  zoneCode: 'TWB',
  levelCode: 'B1',
  year: '2026',
};

const format = (pattern: string, sequence = 42) =>
  formatPattern(parsed(pattern), { ...values, sequence });

function parsed(pattern: string) {
  const result = parseNumberPattern(pattern, 'project_type');
  if (!result.ok) throw new Error(`${pattern}: ${result.problem}`);
  return result.parts;
}

describe('parseNumberPattern', () => {
  it.each([
    ['RFI-{PROJ}-{SEQ:4}', 'RFI-AZR-0042'],
    ['{PROJ}-{ORG}-{DISC}-{TYPE}-{SEQ:4}', 'AZR-MEC-STR-DWG-0042'],
    ['LTR/{PROJ}/{ORG}/{YY}.{SEQ:6}', 'LTR/AZR/MEC/26.000042'],
    ['{ZONE}_NCR_{SEQ:1}', 'TWB_NCR_42'],
    ['SI{SEQ:3}', 'SI042'],
    ['{YYYY}/{YY}-{SEQ:3}', '2026/26-042'],
    // The ISO 19650 field order: project, originator, zone, level, type, discipline, number.
    ['{PROJ}-{ORG}-{ZONE}-{LEVEL}-{TYPE}-{DISC}-{SEQ:4}', 'AZR-MEC-TWB-B1-DWG-STR-0042'],
  ])('formats %s as %s', (pattern, expected) => {
    expect(format(pattern)).toBe(expected);
  });

  it('never truncates a sequence longer than its padding', () => {
    expect(format('X-{SEQ:2}', 12345)).toBe('X-12345');
  });

  it.each([
    ['', PATTERN_PROBLEMS.length],
    [`${'A'.repeat(60)}{SEQ:4}`, PATTERN_PROBLEMS.length],
    ['RFI-{PROJ}', PATTERN_PROBLEMS.sequence],
    ['{SEQ:4}-{SEQ:4}', PATTERN_PROBLEMS.sequence],
    ['RFI-{SEQ}', PATTERN_PROBLEMS.token],
    ['RFI-{SEQ:0}', PATTERN_PROBLEMS.token],
    ['RFI-{SEQ:9}', PATTERN_PROBLEMS.token],
    ['RFI-{REV}-{SEQ:4}', PATTERN_PROBLEMS.token],
    ['RFI-{YYY}-{SEQ:4}', PATTERN_PROBLEMS.token],
    ['RFI-{proj}-{SEQ:4}', PATTERN_PROBLEMS.token],
    ['RFI-{PROJ-{SEQ:4}', PATTERN_PROBLEMS.token],
    ['RFI-}-{SEQ:4}', PATTERN_PROBLEMS.character],
    ['rfi-{SEQ:4}', PATTERN_PROBLEMS.character],
    ['RFI {SEQ:4}', PATTERN_PROBLEMS.character],
    ['RFI-{SEQ:4}\n', PATTERN_PROBLEMS.character],
    ['{PROJ}{SEQ:4}', PATTERN_PROBLEMS.separator],
    ['{ORG}X{DISC}-{SEQ:4}', PATTERN_PROBLEMS.separator],
    [`${'{YY}-'.repeat(8)}{SEQ:1}`, PATTERN_PROBLEMS.tokenCount],
  ])('refuses %j (%s)', (pattern, problem) => {
    expect(parseNumberPattern(pattern, 'project_type')).toEqual({ ok: false, problem });
  });

  it.each([
    ['project_type_discipline', 'D-{DISC}-{SEQ:4}'],
    ['project_type_discipline', 'D-{TYPE}-{SEQ:4}'],
    ['originator_org', 'L-{SEQ:4}'],
  ] as const)('needs every token the %s scope depends on (%s)', (scope, pattern) => {
    expect(parseNumberPattern(pattern, scope)).toEqual({
      ok: false,
      problem: PATTERN_PROBLEMS.scopeToken,
    });
  });

  it('gives every series a valid default', () => {
    for (const scope of SEQUENCE_SCOPES) {
      expect(parseNumberPattern(defaultPattern('MEMO'), 'project_type').ok, scope).toBe(true);
    }
    expect(format(defaultPattern('RFI'))).toBe('RFI-AZR-0042');
  });
});

describe('scopeKeyOf', () => {
  it('keys one counter per scope value', () => {
    expect(scopeKeyOf('project_type', values)).toBe('');
    expect(scopeKeyOf('project_type_discipline', values)).toBe('DWG|STR');
    expect(scopeKeyOf('originator_org', values)).toBe('MEC');
  });

  it('has no key when a value the scope needs is missing', () => {
    expect(scopeKeyOf('originator_org', {})).toBeUndefined();
    expect(scopeKeyOf('project_type_discipline', { typeCode: 'DWG' })).toBeUndefined();
  });
});
