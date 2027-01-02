import { describe, expect, it } from 'vitest';
import {
  allowsReinspection,
  chainOutcome,
  reinspectionSource,
  nextStatus,
  resultGaps,
  worstOutcome,
  type VisitFacts,
} from './inspection.js';

describe('the lifecycle of an authority visit (design §3.2)', () => {
  it.each([
    ['requested', 'schedule', 'scheduled'],
    ['requested', 'cancel', 'cancelled'],
    ['scheduled', 'schedule', 'scheduled'],
    ['scheduled', 'cancel', 'cancelled'],
    ['scheduled', 'mark_held', 'held'],
    ['scheduled', 'record_result', 'result_recorded'],
    ['held', 'record_result', 'result_recorded'],
  ] as const)('%s, %s, gives %s', (status, command, next) => {
    expect(nextStatus(status, command)).toBe(next);
  });

  it.each([
    ['requested', 'mark_held'],
    ['requested', 'record_result'],
    ['held', 'schedule'],
    ['held', 'cancel'],
    ['result_recorded', 'cancel'],
    ['result_recorded', 'record_result'],
    ['cancelled', 'schedule'],
  ] as const)('%s takes no %s', (status, command) => {
    expect(nextStatus(status, command)).toBeNull();
  });
});

describe('what a result needs', () => {
  const full = { hasReport: true, reason: null, actionCount: 1 };

  it.each(['passed', 'passed_with_comments', 'failed', 'violation_recorded'] as const)(
    '%s needs the authority’s report',
    (result) => {
      expect(resultGaps('held', result, { ...full, hasReport: false })).toContain('report');
    },
  );

  it('asks a visit that was not held for a reason and no report', () => {
    expect(
      resultGaps('scheduled', 'not_held', { ...full, hasReport: false, actionCount: 0 }),
    ).toEqual(['reason']);
    expect(
      resultGaps('scheduled', 'not_held', { hasReport: false, reason: 'Rain', actionCount: 0 }),
    ).toEqual([]);
  });

  it('asks a pass with comments for at least one action', () => {
    expect(resultGaps('held', 'passed_with_comments', { ...full, actionCount: 0 })).toEqual([
      'actions',
    ]);
  });

  it('takes no result but "not held" before the visit happened', () => {
    expect(resultGaps('scheduled', 'passed', { ...full, actionCount: 0 })).toEqual(['held']);
    expect(resultGaps('held', 'not_held', { ...full, reason: 'x', actionCount: 0 })).toEqual([
      'held',
    ]);
  });

  it('takes no action with a clean pass or a visit that did not happen', () => {
    expect(resultGaps('held', 'passed', full)).toEqual(['no_actions']);
  });
});

describe('a re-inspection', () => {
  it.each(['failed', 'passed_with_comments', 'violation_recorded'] as const)(
    'follows %s',
    (result) => {
      expect(allowsReinspection(result)).toBe(true);
    },
  );

  it.each(['passed', 'not_held', null] as const)('does not follow %s', (result) => {
    expect(allowsReinspection(result)).toBe(false);
  });
});

describe('the visit a further attempt follows', () => {
  const visit = (
    attemptNo: number,
    result: VisitFacts['result'],
    status: VisitFacts['status'] = 'result_recorded',
    report: VisitFacts['report'] = 'clean',
  ): VisitFacts => ({ attemptNo, result, status, report, accepted: false });

  it.each([
    ['a failure', [visit(1, 'failed')], 1],
    ['a failure, the next cancelled', [visit(1, 'failed'), visit(2, null, 'cancelled')], 1],
    ['a failure, the next not held', [visit(1, 'failed'), visit(2, 'not_held')], 1],
    ['a second failure', [visit(1, 'failed'), visit(2, 'failed')], 2],
    ['a failure, the next still booked', [visit(1, 'failed'), visit(2, null, 'scheduled')], null],
    ['a pass', [visit(1, 'passed')], null],
    ['a pass whose report is checked', [visit(1, 'passed', 'result_recorded', 'checking')], null],
    ['a pass whose report was refused', [visit(1, 'passed', 'result_recorded', 'refused')], 1],
    ['a failure, then a pass', [visit(1, 'failed'), visit(2, 'passed')], null],
    ['nothing judged', [visit(1, null, 'cancelled')], null],
  ] as const)('%s', (_name, chain, attemptNo) => {
    expect(reinspectionSource(chain)?.attemptNo ?? null).toBe(attemptNo);
  });
});

describe('what a chain of visits says about its requirement', () => {
  const visit = (attemptNo: number, result: VisitFacts['result'], status = 'result_recorded') =>
    ({ attemptNo, result, status, report: 'clean', accepted: true }) as VisitFacts;
  const unread = (report: VisitFacts['report']) => ({ ...visit(1, 'passed'), report });

  it.each([
    ['no visit', [], 0, null],
    ['only a booking', [visit(1, null, 'scheduled')], 0, 'pending'],
    ['only a cancelled visit', [visit(1, null, 'cancelled')], 0, null],
    ['a pass', [visit(1, 'passed')], 0, 'passed'],
    ['comments still open', [visit(1, 'passed_with_comments')], 2, 'open_actions'],
    ['comments all closed', [visit(1, 'passed_with_comments')], 0, 'passed'],
    ['a failure with open comments', [visit(1, 'failed')], 1, 'failed'],
    ['a violation', [visit(1, 'violation_recorded')], 0, 'failed'],
    ['a pass after a failure', [visit(1, 'failed'), visit(2, 'passed')], 0, 'passed'],
    [
      'a pass after a failure, comments open',
      [visit(1, 'failed'), visit(2, 'passed')],
      1,
      'open_actions',
    ],
    ['a failure, the next booked', [visit(1, 'failed'), visit(2, null, 'scheduled')], 0, 'failed'],
    ['a pass, then not held', [visit(1, 'passed'), visit(2, 'not_held')], 0, 'passed'],
    ['a pass whose report is not scanned yet', [unread('checking')], 0, 'pending'],
    ['a pass whose report the scan refused', [unread('refused')], 0, 'pending'],
    ['a pass with no report', [unread(null)], 0, 'pending'],
    ['a pass nobody accepted', [{ ...visit(1, 'passed'), accepted: false }], 0, 'unaccepted'],
  ] as const)('%s', (_name, visits, openActions, outcome) => {
    expect(chainOutcome(visits, openActions)).toBe(outcome);
  });
});

describe('an item with visits at several places', () => {
  it.each([
    [[], null],
    [['passed'], 'passed'],
    [['passed', 'pending'], 'pending'],
    [['pending', 'open_actions'], 'open_actions'],
    [['passed', 'unaccepted'], 'unaccepted'],
    [['unaccepted', 'pending'], 'pending'],
    [['open_actions', 'failed', 'passed'], 'failed'],
  ] as const)('%j gives %s', (outcomes, worst) => {
    expect(worstOutcome(outcomes)).toBe(worst);
  });
});
