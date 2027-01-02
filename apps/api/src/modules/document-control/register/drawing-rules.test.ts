import { describe, expect, it } from 'vitest';
import {
  mayIssueForConstruction,
  mayIssueForTender,
  mayMove,
  nextRevisionCode,
  revisionCode,
  type RevisionAction,
  revisionFile,
} from './drawing-rules.js';

describe('revision codes (design 02 §2.3, AC-16)', () => {
  it.each([
    [1, 'P01'],
    [9, 'P09'],
    [10, 'P10'],
    [120, 'P120'],
  ])('preliminary revision %i is %s', (seq, code) => {
    expect(revisionCode('preliminary', seq)).toBe(code);
  });

  it('starts the contract series again at C01', () => {
    expect(revisionCode('contract', 1)).toBe('C01');
    expect(revisionCode('contract', 12)).toBe('C12');
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses the sequence %s', (seq) => {
    expect(() => revisionCode('preliminary', seq)).toThrow(RangeError);
  });
});

describe('the next code of a drawing', () => {
  it.each([
    ['preliminary', [], 'P01'],
    ['preliminary', ['P01', 'P02'], 'P03'],
    ['contract', [], 'C01'],
    // The number counts inside its phase.
    ['contract', ['P01', 'P02'], 'C01'],
    ['contract', ['P01', 'P02', 'C01'], 'C02'],
  ] as const)('in the %s phase after %j is %s', (phase, codes, next) => {
    expect(nextRevisionCode(phase, codes)).toBe(next);
  });
});

describe('issue for construction', () => {
  it.each([
    ['concept', 'preliminary', true],
    ['schematic', 'preliminary', true],
    ['detailed_design', 'preliminary', true],
    ['ifc', 'contract', false],
    ['shop_drawing', 'preliminary', false],
    ['as_built', 'preliminary', false],
  ] as const)('of a %s drawing in the %s phase is %s', (drawingType, revisionPhase, may) => {
    expect(mayIssueForConstruction({ drawingType, revisionPhase })).toBe(may);
  });
});

describe('moves between containers (design 02 §3.2)', () => {
  const containers = ['wip', 'shared', 'published', 'archived'] as const;
  const allowed: Record<RevisionAction, [string, string]> = {
    share: ['wip', 'shared'],
    'withdraw-to-wip': ['shared', 'wip'],
    publish: ['shared', 'published'],
    withdraw: ['published', 'archived'],
  };

  it.each(Object.entries(allowed))('%s moves only from %s', (action, [from, to]) => {
    for (const container of containers) {
      expect(mayMove(action as RevisionAction, container)).toBe(
        container === from ? to : undefined,
      );
    }
  });
});

describe('the file a revision goes out with', () => {
  const file = (id: string, status: string) => ({ id, status, sha256: 'a'.repeat(64) });

  it.each([
    ['no upload at all', [], { state: 'missing' }],
    ['only discarded uploads', [file('1', 'infected'), file('2', 'deleted')], { state: 'missing' }],
    [
      'a newest upload still arriving',
      [file('2', 'pending_upload'), file('1', 'clean')],
      {
        state: 'not-ready',
      },
    ],
    ['a failed scan', [file('1', 'scan_failed')], { state: 'not-ready' }],
    [
      'a discarded upload after a clean one',
      [file('2', 'rejected'), file('1', 'clean')],
      {
        state: 'ready',
        id: '1',
        sha256: 'a'.repeat(64),
      },
    ],
  ])('%s', (_name, files, expected) => {
    expect(revisionFile(files)).toEqual(expected);
  });
});

describe('mayIssueForTender', () => {
  const design = {
    drawingType: 'detailed_design',
    currentIsContract: false,
    currentStatusCode: null,
  } as const;

  it.each([
    ['a design drawing with nothing published', design, true],
    ['one whose published revision is for tender', { ...design, currentStatusCode: 'IFT' }, true],
    ['a shop drawing', { ...design, drawingType: 'shop_drawing' }, false],
    ['an as-built drawing', { ...design, drawingType: 'as_built' }, false],
    ['a published contract revision', { ...design, currentIsContract: true }, false],
    ['a published code for construction', { ...design, currentStatusCode: 'IFC' }, false],
  ] as const)('%s', (_name, drawing, may) => {
    expect(mayIssueForTender(drawing)).toBe(may);
  });
});
