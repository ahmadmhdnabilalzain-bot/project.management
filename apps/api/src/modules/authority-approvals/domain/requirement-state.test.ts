import { describe, expect, it } from 'vitest';
import { computeState, countsAsMet, type RequirementFacts } from './requirement-state.js';

const TODAY = '2026-06-15';

const facts = (over: Partial<RequirementFacts> = {}): RequirementFacts => ({
  decision: 'open',
  applicability: 'applies',
  needsAcceptance: false,
  reapprovalOpen: false,
  document: null,
  ...over,
});

const doc = (expiresOn: string | null = null, accepted = false, ready = true) => ({
  expiresOn,
  accepted,
  ready,
});

/** Every combination of the stored columns and the evidence, with the state it must give. */
const TABLE: readonly (readonly [string, Partial<RequirementFacts>, string])[] = [
  ['withdrawn beats everything', { decision: 'withdrawn', document: doc() }, 'withdrawn'],
  ['withdrawn and unanswered', { decision: 'withdrawn', applicability: 'unanswered' }, 'withdrawn'],
  ['not applicable', { applicability: 'not_applicable' }, 'not_applicable'],
  [
    'not applicable though expired',
    { applicability: 'not_applicable', document: doc('2000-01-01') },
    'not_applicable',
  ],
  ['unanswered', { applicability: 'unanswered' }, 'unanswered'],
  ['unanswered even with a file', { applicability: 'unanswered', document: doc() }, 'unanswered'],
  ['unanswered though waived', { applicability: 'unanswered', decision: 'waived' }, 'unanswered'],
  ['waived', { decision: 'waived' }, 'waived'],
  ['waived with an expired file', { decision: 'waived', document: doc('2000-01-01') }, 'waived'],
  ['waived and reapproval open', { decision: 'waived', reapprovalOpen: true }, 'waived'],
  ['reapproval open with a file', { reapprovalOpen: true, document: doc() }, 'reapproval_needed'],
  ['reapproval open with none', { reapprovalOpen: true }, 'reapproval_needed'],
  ['nothing attached', {}, 'missing'],
  ['nothing attached, needs acceptance', { needsAcceptance: true }, 'missing'],
  ['a file', { document: doc() }, 'met'],
  ['a file still being scanned', { document: doc(null, false, false) }, 'in_progress'],
  ['a file that ends today', { document: doc(TODAY) }, 'met'],
  ['a file that ended yesterday', { document: doc('2026-06-14') }, 'expired'],
  ['awaiting acceptance', { needsAcceptance: true, document: doc() }, 'awaiting_acceptance'],
  ['accepted', { needsAcceptance: true, document: doc(null, true) }, 'met'],
  ['accepted but expired', { needsAcceptance: true, document: doc('2026-06-14', true) }, 'expired'],
  [
    'expired before it was accepted',
    { needsAcceptance: true, document: doc('2026-06-14') },
    'expired',
  ],
];

describe('computeState', () => {
  it.each(TABLE)('%s', (_name, over, expected) => {
    expect(computeState(facts(over), TODAY)).toBe(expected);
  });
});

describe('countsAsMet', () => {
  it.each([
    ['met', true],
    ['waived', true],
    ['not_applicable', true],
    ['withdrawn', true],
    ['missing', false],
    ['unanswered', false],
    ['expired', false],
    ['awaiting_acceptance', false],
    ['reapproval_needed', false],
    ['failed', false],
    ['open_actions', false],
    ['in_progress', false],
  ] as const)('%s → %s', (state, expected) => {
    expect(countsAsMet(state)).toBe(expected);
  });
});

describe('a requirement judged by visits', () => {
  const facts = {
    decision: 'open',
    applicability: 'applies',
    needsAcceptance: false,
    reapprovalOpen: false,
    document: null,
  } as const;

  it.each([
    [null, 'missing'],
    ['pending', 'in_progress'],
    ['passed', 'met'],
    ['open_actions', 'open_actions'],
    ['failed', 'failed'],
  ] as const)('%s gives %s', (inspection, state) => {
    expect(computeState({ ...facts, inspection }, '2027-01-01')).toBe(state);
  });

  it('waits for a second person to accept the report of a pass, where the item needs it', () => {
    const passed = { ...facts, inspection: 'unaccepted' } as const;
    expect(computeState({ ...passed, needsAcceptance: true }, '2027-01-01')).toBe(
      'awaiting_acceptance',
    );
    expect(computeState({ ...passed, needsAcceptance: false }, '2027-01-01')).toBe('met');
  });

  it('stays waived whatever the visit said', () => {
    const waived = { ...facts, decision: 'waived', inspection: 'failed' } as const;
    expect(computeState(waived, '2027-01-01')).toBe('waived');
  });
});
