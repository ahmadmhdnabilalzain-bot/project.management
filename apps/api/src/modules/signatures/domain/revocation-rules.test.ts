import { describe, expect, it } from 'vitest';
import { nextRevocationStep, type RevocationQuestion } from './revocation-rules.js';

const SIGNER = { userId: 'signer', organisationId: 'company' };
const FIRST = { userId: 'first', organisationId: 'company' };
const SECOND = { userId: 'second', organisationId: 'company' };

const ask = (changes: Partial<RevocationQuestion> = {}) =>
  nextRevocationStep({
    signer: SIGNER,
    caller: FIRST,
    revoked: false,
    approvals: 1,
    askedBy: [],
    ...changes,
  });

describe('what a request to revoke a signature does', () => {
  it('revokes at once where one person is enough', () => {
    expect(ask()).toEqual({ kind: 'revoke', revokedBy: 'first', secondApproverId: null });
  });

  it.each([
    ['a person of another company', { caller: { userId: 'x', organisationId: 'other' } }],
    ['the signer', { caller: SIGNER }],
    ['a signature that is revoked already', { revoked: true }],
  ])('is refused for %s', (_case, changes) => {
    expect(ask(changes).kind).toBe('refused');
  });

  // Each refusal names itself, so that the caller is told which it is.
  it('names the refusal', () => {
    expect(ask({ caller: SIGNER })).toEqual({ kind: 'refused', refusal: 'ownSignature' });
    expect(ask({ revoked: true })).toEqual({ kind: 'refused', refusal: 'alreadyRevoked' });
    expect(ask({ caller: { userId: 'x', organisationId: 'o' } })).toEqual({
      kind: 'refused',
      refusal: 'notOwnCompany',
    });
  });

  describe('where two people are needed', () => {
    it('only records the first', () => {
      expect(ask({ approvals: 2 })).toEqual({ kind: 'request' });
    });

    it('does not take the same person twice', () => {
      expect(ask({ approvals: 2, askedBy: ['first'] })).toEqual({ kind: 'waiting' });
    });

    it('revokes on the second, and names both', () => {
      expect(ask({ approvals: 2, askedBy: ['first'], caller: SECOND })).toEqual({
        kind: 'revoke',
        revokedBy: 'first',
        secondApproverId: 'second',
      });
    });

    it('never counts the signer', () => {
      expect(ask({ approvals: 2, askedBy: ['first'], caller: SIGNER }).kind).toBe('refused');
    });
  });
});
