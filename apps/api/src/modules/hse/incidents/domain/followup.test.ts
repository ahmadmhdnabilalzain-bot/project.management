import { describe, expect, it } from 'vitest';
import { type CloseFacts, closeBlocker, isOwnWork, missingCauses } from './followup.js';

describe('the causes an investigation needs', () => {
  it.each([
    ['full', 'fatality', [], ['root', 'contributing']],
    ['full', 'lost_time', ['root'], ['contributing']],
    ['full', 'lost_time', ['root', 'contributing'], []],
    ['full', 'near_miss', ['immediate'], ['root', 'contributing']],
    ['basic', 'first_aid', ['contributing'], ['root']],
    ['basic', 'first_aid', ['root'], []],
    ['basic', 'near_miss', [], ['root']],
    ['basic', 'near_miss', ['immediate'], []],
  ] as const)('%s, %s with %j lacks %j', (level, incidentClass, kinds, lacks) => {
    expect(missingCauses(level, incidentClass, kinds)).toEqual(lacks);
  });
});

const READY: CloseFacts = {
  pendingNotices: 0,
  workStopped: true,
  workResumed: true,
  investigationAccepted: true,
  missingCauses: 0,
  level: 'full',
  actions: [
    { type: 'immediate', status: 'open', effectivenessResult: null },
    { type: 'corrective', status: 'verified', effectivenessResult: null },
    { type: 'preventive', status: 'verified', effectivenessResult: 'effective' },
  ],
};

describe('what keeps an incident open', () => {
  it('lets a finished one close', () => {
    expect(closeBlocker(READY)).toBeNull();
  });

  it.each([
    ['notices', { pendingNotices: 1 }],
    ['work_not_resumed', { workResumed: false }],
    ['investigation', { investigationAccepted: false }],
    ['investigation', { missingCauses: 1 }],
    ['actions', { actions: [{ type: 'corrective', status: 'done', effectivenessResult: null }] }],
    [
      'effectiveness',
      { actions: [{ type: 'preventive', status: 'verified', effectivenessResult: null }] },
    ],
  ] as const)('names %s', (blocker, change) => {
    expect(closeBlocker({ ...READY, ...change })).toBe(blocker);
  });

  it('wants another action after one that did not work', () => {
    const failed = { type: 'preventive', status: 'verified', effectivenessResult: 'not_effective' };
    const next = { type: 'corrective', status: 'verified', effectivenessResult: null };
    const facts = (actions: unknown) => ({ ...READY, actions }) as CloseFacts;
    expect(closeBlocker(facts([failed]))).toBe('effectiveness');
    expect(closeBlocker(facts([failed, next]))).toBeNull();
  });

  it('asks a basic investigation for no effectiveness check', () => {
    const actions: CloseFacts['actions'] = [
      { type: 'preventive', status: 'verified', effectivenessResult: null },
    ];
    expect(closeBlocker({ ...READY, level: 'basic', actions })).toBeNull();
  });

  it('does not ask a stoppage that never was to be resumed', () => {
    expect(closeBlocker({ ...READY, workStopped: false, workResumed: false })).toBeNull();
  });
});

describe('isOwnWork', () => {
  const written = { investigatorUserId: 'a', submittedBy: 'b', contributorIds: ['c'] };

  it.each(['a', 'b', 'c'])('counts %s, who had a hand in it', (userId) => {
    expect(isOwnWork(written, userId)).toBe(true);
  });

  it('does not count somebody who had none', () => {
    expect(isOwnWork(written, 'd')).toBe(false);
  });
});
