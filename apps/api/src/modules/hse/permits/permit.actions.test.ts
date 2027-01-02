import { describe, expect, it, vi } from 'vitest';
import { permitActions, type ActionFacts } from './permit.actions.js';
import type { Caller } from '../hse.commands.js';
import type { StoredPermit } from './permit.repository.js';

/** The rights the caller holds in a test: the policy itself is tested elsewhere. */
const rights = new Set<string>();
vi.mock('../hse.access.js', () => ({
  may: (_principal: unknown, _project: string, permission: string) => rights.has(permission),
}));

const NOW = new Date('2027-01-02T06:00:00Z');
const ALL = ['edit', 'submit', 'issue', 'suspend', 'renew', 'close'].map((one) => `ptw:${one}`);

const permit = (over: Partial<StoredPermit> = {}) =>
  ({
    typeKey: 'hot_works',
    ownerOrgId: 'own',
    holderUserId: 'holder',
    createdBy: 'holder',
    issuerUserId: 'issuer',
    authoriserUserId: null,
    suspendedOrgId: null,
    suspendedBy: null,
    renewalRequestedBy: null,
    validFrom: new Date('2027-01-01T08:00:00Z'),
    validTo: new Date('2027-01-02T08:00:00Z'),
    ...over,
  }) as StoredPermit;

function offered(
  userId: string,
  status: ActionFacts['status'],
  facts: Partial<ActionFacts> = {},
  { orgId = 'own', partyTypeId = 'main_contractor', holding = ALL } = {},
) {
  rights.clear();
  holding.forEach((right) => rights.add(right));
  const caller = { projectId: 'p', principal: { userId, orgId, partyTypeId } } as Caller;
  return permitActions(caller, {
    permit: permit(),
    status,
    now: NOW,
    stopper: [],
    renewalDays: [],
    hasOpenConflict: false,
    ...facts,
  });
}

/** Without `record`, which every holder's right gives and one test below covers on its own. */
const actions = (...args: Parameters<typeof offered>) =>
  offered(...args).filter((action) => action !== 'record');

describe('what a caller may do with a permit', () => {
  it('is nothing once it ended', () => {
    expect(actions('holder', 'closed')).toEqual([]);
    expect(actions('holder', 'expired')).toEqual([]);
    expect(actions('second', 'closed', { hasOpenConflict: true })).toEqual([]);
  });

  it('is recording a reading for as long as the permit runs, stopped or not', () => {
    for (const status of ['pending_checks', 'issued', 'active', 'suspended'] as const) {
      expect(offered('holder', status)).toContain('record');
    }
    expect(offered('x', 'suspended', {}, { orgId: 'other' })).not.toContain('record');
    expect(offered('holder', 'suspended', {}, { holding: ['ptw:suspend'] })).not.toContain(
      'record',
    );
  });

  it('is changing and sending while it is a draft or came back, for its company', () => {
    expect(actions('holder', 'requested')).toEqual(['edit', 'submit']);
    expect(actions('holder', 'rejected')).toEqual(['edit', 'submit']);
    expect(actions('x', 'requested', {}, { orgId: 'other' })).toEqual([]);
    expect(actions('holder', 'requested', {}, { holding: [] })).toEqual([]);
  });

  it('is taking over, by somebody who did not sign it', () => {
    expect(actions('holder', 'issued')).toEqual(['accept']);
    expect(actions('issuer', 'issued')).toEqual([]);
    // Lifting needs two signatures: issued is not yet enough.
    const two = { permit: permit({ typeKey: 'lifting', authoriserUserId: 'authoriser' }) };
    expect(actions('holder', 'issued', two)).toEqual([]);
    expect(actions('holder', 'authorised', two)).toEqual(['accept']);
    expect(actions('authoriser', 'authorised', two)).toEqual([]);
  });

  it('is accepting an overlap, by somebody who neither asked nor holds', () => {
    const open = { hasOpenConflict: true };
    expect(actions('issuer2', 'pending_checks', open)).toEqual(['acknowledge']);
    expect(actions('holder', 'pending_checks', open)).toEqual([]);
    const taken = { ...open, permit: permit({ createdBy: 'maker' }) };
    expect(actions('holder', 'pending_checks', taken)).toEqual([]);
    expect(
      actions('maker', 'pending_checks', { ...open, permit: permit({ createdBy: 'maker' }) }),
    ).toEqual([]);
    expect(actions('issuer2', 'requested', open)).toEqual(['edit', 'submit']);
    expect(actions('issuer2', 'pending_checks')).toEqual([]);
  });

  it('is asking for the next day, and approving it by a second person', () => {
    const asked = { permit: permit({ renewalRequestedBy: 'asker' }) };
    expect(actions('asker', 'renewal_due')).toContain('requestRenewal');
    expect(actions('second', 'renewal_due')).not.toContain('renew');
    expect(actions('second', 'renewal_due', asked)).toContain('renew');
    expect(actions('asker', 'renewal_due', asked)).not.toContain('renew');
    expect(actions('holder', 'renewal_due', asked)).not.toContain('renew');
    expect(actions('second', 'active', asked)).toEqual(['suspend', 'close']);
  });

  it('offers no renewal twice on one Dubai day, nor past the longest time', () => {
    const today = { renewalDays: ['2027-01-02'] };
    expect(actions('asker', 'renewal_due', today)).toEqual(['suspend', 'close']);
    const old = { permit: permit({ validFrom: new Date('2026-12-26T08:00:00Z') }) };
    expect(actions('asker', 'renewal_due', old)).toEqual(['suspend', 'close']);
  });

  it('is lifting a stop, never by who made it', () => {
    const stopped = { permit: permit({ suspendedOrgId: 'own', suspendedBy: 'stopper' }) };
    expect(actions('other', 'suspended', stopped)).toEqual(['lift']);
    expect(actions('stopper', 'suspended', stopped)).toEqual([]);
    const another = { orgId: 'rival', partyTypeId: 'enabling_contractor' };
    expect(actions('rival', 'suspended', stopped, another)).toEqual([]);
  });
});
