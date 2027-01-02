import { describe, expect, it } from 'vitest';
import { decisionReaders } from './decision.readers.js';

const decision = { ownerOrgId: 'owner', addressedOrgId: 'asked', affectedOrgId: 'affected' };
const nobody = { overseers: [], employers: [], withoutLogin: new Set<string>() };

describe('who reads a sent decision', () => {
  it('gives the company asked the addressee grant, even when it also oversees', () => {
    const readers = decisionReaders(decision, { ...nobody, overseers: ['asked', 'pmc'] });

    expect(Object.fromEntries(readers)).toEqual({
      asked: 'addressee',
      affected: 'copy',
      pmc: 'copy',
    });
  });

  it('grants nothing to the company that raised it', () => {
    const readers = decisionReaders(decision, {
      ...nobody,
      overseers: ['owner'],
      employers: ['owner'],
    });

    expect(readers.has('owner')).toBe(false);
  });

  it('grants nothing to a company without a sign-in', () => {
    const readers = decisionReaders(decision, {
      ...nobody,
      employers: ['main'],
      withoutLogin: new Set(['affected']),
    });

    expect([...readers.keys()].sort()).toEqual(['asked', 'main']);
  });
});
