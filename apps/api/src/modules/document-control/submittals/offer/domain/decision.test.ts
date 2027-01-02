import type { ComparisonResult } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { answerProblem, type DecidedOffer } from './decision.js';

const result = (maker: ComparisonResult['maker']): ComparisonResult => ({
  clauses: [
    { clause: '1', verdict: 'deviates' },
    { clause: '2', verdict: 'missing' },
    { clause: '3', verdict: 'deviates' },
    { clause: '4', verdict: 'judge' },
  ],
  maker,
  summary: {
    total: 4,
    complies: 0,
    better: 0,
    deviates: 2,
    missing: 1,
    judge: 1,
    mandatoryOpen: 2,
  },
  unrequested: [],
});

const offer = (approves: boolean, maker: ComparisonResult['maker'] = 'listed'): DecidedOffer => ({
  approves,
  clauses: [
    { clause: '1', mandatory: true },
    { clause: '2', mandatory: true },
    { clause: '3', mandatory: false },
    { clause: '4', mandatory: true },
  ],
  result: result(maker),
});

const reason = (clause: string) => ({ clause, reason: 'Accepted.' });
const answers = (clauses: string[], acceptEqual = false) => ({
  reasons: clauses.map(reason),
  acceptEqual,
});

describe('what a decision on an offer must say', () => {
  it('asks a reason for each mandatory clause that is not plainly met, and no other', () => {
    expect(answerProblem(offer(true), answers([]))).toEqual({
      kind: 'reasons_missing',
      clauses: ['1', '2', '4'],
    });
    expect(answerProblem(offer(true), answers(['1']))).toEqual({
      kind: 'reasons_missing',
      clauses: ['2', '4'],
    });
    expect(answerProblem(offer(true), answers(['1', '2', '4']))).toBeNull();
  });

  it.each(['3', '9'])('takes no reason for clause %s, which nothing asks about', (extra) => {
    expect(answerProblem(offer(true), answers(['1', '2', '4', extra]))).toEqual({
      kind: 'not_asked',
      path: 'clauseReasons',
    });
  });

  it('asks nothing of a decision that sends the offer back, and takes nothing with it', () => {
    expect(answerProblem(offer(false), answers([]))).toBeNull();
    expect(answerProblem(offer(false), answers(['1']))).toMatchObject({ path: 'clauseReasons' });
    expect(answerProblem(offer(false, 'equal_proposed'), answers([], true))).toMatchObject({
      path: 'acceptEqual',
    });
  });

  it.each(['listed', 'not_listed', 'not_stated'] as const)(
    'accepts no equal where the maker is %s',
    (maker) => {
      expect(answerProblem(offer(true, maker), answers(['1', '2', '4'], true))).toMatchObject({
        path: 'acceptEqual',
      });
    },
  );

  it('accepts an equal that is proposed', () => {
    expect(answerProblem(offer(true, 'equal_proposed'), answers(['1', '2', '4'], true))).toBeNull();
  });
});
