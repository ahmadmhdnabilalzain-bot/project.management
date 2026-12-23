import { describe, expect, it } from 'vitest';
import { needsAnswer, pointState, type PointHistory } from './point-state.js';

const history = (over: Partial<PointHistory> = {}): PointHistory => ({
  madeOn: 1,
  answeredOn: [],
  verdicts: [],
  approvedOn: [],
  ...over,
});
const close = (revisionNo: number, stageIndex = 1) => ({
  revisionNo,
  stageIndex,
  verdict: 'close' as const,
});
const reopen = (revisionNo: number, stageIndex = 1) => ({
  ...close(revisionNo, stageIndex),
  verdict: 'reopen' as const,
});

describe('the state of a point', () => {
  it('is open until it is answered, and answered until it is judged', () => {
    expect(pointState(history(), 2)).toBe('open');
    expect(pointState(history({ answeredOn: [2] }), 2)).toBe('answered');
  });

  it('is closed by the reviewer, and open again when reopened', () => {
    expect(pointState(history({ answeredOn: [2], verdicts: [close(2)] }), 2)).toBe('closed');
    expect(pointState(history({ answeredOn: [2], verdicts: [reopen(2)] }), 2)).toBe('open');
  });

  it('is answered again by a later answer, and stays closed once closed', () => {
    const reopened = history({ answeredOn: [2, 3], verdicts: [reopen(2)] });

    expect(pointState(reopened, 3)).toBe('answered');
    expect(pointState(history({ answeredOn: [2], verdicts: [close(2)] }), 3)).toBe('closed');
  });

  it('counts nothing later than the revision asked about', () => {
    const later = history({ answeredOn: [2, 3], verdicts: [reopen(2), close(3)] });

    expect(pointState(later, 1)).toBe('open');
    expect(pointState(later, 2)).toBe('open');
    expect(pointState(later, 3)).toBe('closed');
  });

  it('takes the later step of one revision, in any order', () => {
    const judged = history({ answeredOn: [2], verdicts: [reopen(2, 2), close(2, 1)] });

    expect(pointState(judged, 2)).toBe('open');
  });

  it('is closed by any later approval, answered or not', () => {
    expect(pointState(history({ answeredOn: [2], approvedOn: [2] }), 2)).toBe('closed');
    expect(pointState(history({ approvedOn: [2] }), 2)).toBe('closed');
    expect(
      pointState(history({ answeredOn: [3], verdicts: [reopen(2)], approvedOn: [3] }), 3),
    ).toBe('closed');
    // An approval not yet reached says nothing.
    expect(pointState(history({ approvedOn: [3] }), 2)).toBe('open');
  });

  it('stays open where the last verdict, given on the approved revision, reopens it', () => {
    const judged = history({ answeredOn: [2], verdicts: [reopen(2)], approvedOn: [2] });

    expect(pointState(judged, 2)).toBe('open');
  });
});

describe('what a revision still has to answer', () => {
  it('asks for every point of an earlier revision that is open and not answered on it', () => {
    expect(needsAnswer(history(), 2)).toBe(true);
    expect(needsAnswer(history({ answeredOn: [2] }), 2)).toBe(false);
    expect(needsAnswer(history({ madeOn: 2 }), 2)).toBe(false);
  });

  it('asks again only for what was reopened or never answered', () => {
    expect(needsAnswer(history({ answeredOn: [2] }), 3)).toBe(false);
    expect(needsAnswer(history({ answeredOn: [2], verdicts: [reopen(2)] }), 3)).toBe(true);
    expect(needsAnswer(history({ answeredOn: [2], verdicts: [close(2)] }), 3)).toBe(false);
    expect(needsAnswer(history({ answeredOn: [2, 3], verdicts: [reopen(2)] }), 3)).toBe(false);
  });
});
