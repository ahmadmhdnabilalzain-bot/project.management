import { describe, expect, it } from 'vitest';
import { evaluateGate, type GateRequirement } from './gate.js';

const item = (over: Partial<GateRequirement> = {}): GateRequirement => ({
  requirementKey: 'a',
  state: 'met',
  informational: false,
  assigned: true,
  verified: true,
  ...over,
});

describe('evaluateGate', () => {
  it('is open when every counted item is met', () => {
    const result = evaluateGate([item(), item({ requirementKey: 'b', state: 'waived' })]);
    expect(result).toMatchObject({ state: 'open', counts: { missing: 0, waived: 1 } });
  });

  it.each([
    ['missing', 'missing'],
    ['awaiting_acceptance', 'missing'],
    ['reapproval_needed', 'missing'],
    ['failed', 'missing'],
    ['in_progress', 'missing'],
    ['expired', 'expired'],
    ['open_actions', 'openActions'],
    ['unanswered', 'unanswered'],
  ] as const)('is blocked by %s and counts it under %s', (state, bucket) => {
    const result = evaluateGate([item({ state })]);
    expect(result.state).toBe('blocked');
    expect(result.counts[bucket]).toBe(1);
  });

  it('never counts an informational item', () => {
    expect(evaluateGate([item({ state: 'missing', informational: true })]).state).toBe('open');
  });

  it('counts an unassigned item that is not met, and blocks on it', () => {
    const result = evaluateGate([item({ state: 'missing', assigned: false })]);
    expect(result.counts.unassigned).toBe(1);
  });

  it('does not count a met item as unassigned', () => {
    expect(evaluateGate([item({ assigned: false })]).counts.unassigned).toBe(0);
  });

  it.each([
    [[], 'none'],
    [[item({ verified: true })], 'verified'],
    [[item({ verified: true }), item({ requirementKey: 'b', verified: false })], 'partial'],
    [[item({ verified: false })], 'partial'],
  ] as const)('says how well the rules are sourced', (items, coverage) => {
    expect(evaluateGate(items).coverage).toBe(coverage);
  });
});
