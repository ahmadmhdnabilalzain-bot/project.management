import { describe, expect, it } from 'vitest';
import {
  AUDIT_GENESIS_HASH,
  computeEventHash,
  hashedEventBody,
  type AuditChainFields,
} from './audit-hash.js';
import { canonicalJson, hashState } from './canonical-json.js';
import { chainLockKey } from './audit-writer.js';

// The golden vectors below come from an independent implementation. To regenerate or
// check them, run `python3 apps/api/test/support/gen_audit_golden.py` (hashlib only).
export const GOLDEN_EVENT: AuditChainFields = {
  id: '11111111-1111-4111-8111-111111111111',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  seq: 1,
  prevHash: AUDIT_GENESIS_HASH,
  occurredAt: new Date('2026-12-07T09:30:00.000Z'),
  actorType: 'user',
  actorId: '22222222-2222-4222-8222-222222222222',
  actingForId: null,
  action: 'document.approve',
  recordType: 'document',
  recordId: '33333333-3333-4333-8333-333333333333',
  ip: '203.0.113.7',
  deviceId: 'dev_01',
  appVersion: '1.4.2',
  beforeHash: hashState({ status: 'draft' }),
  afterHash: hashState({ status: 'approved' }),
};

describe('audit hash', () => {
  it('has a genesis prev_hash of 64 zeros', () => {
    expect(AUDIT_GENESIS_HASH).toBe('0'.repeat(64));
  });

  it('canonicalises the event body exactly as pinned (storage contract)', () => {
    expect(canonicalJson(hashedEventBody(GOLDEN_EVENT))).toBe(
      '{"acting_for_id":null,"action":"document.approve","actor_id":"22222222-2222-4222-8222-222222222222","actor_type":"user","after_hash":"c2d6bb123e083756eeb4a59313c74ceae7899a1215bda35de1e2ce06d69e4d50","app_version":"1.4.2","before_hash":"b4bcf6615087d4f7605a0a1331bd7c801f4f9385675342d00160ac556c65a8a1","device_id":"dev_01","id":"11111111-1111-4111-8111-111111111111","ip":"203.0.113.7","occurred_at":"2026-12-07T09:30:00.000Z","prev_hash":"0000000000000000000000000000000000000000000000000000000000000000","record_id":"33333333-3333-4333-8333-333333333333","record_type":"document","seq":1,"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}',
    );
  });

  it('matches the golden hash from an independent implementation', () => {
    expect(computeEventHash(GOLDEN_EVENT)).toBe(
      'eb7cc6c8266596119df4821c2e5365e7761a30b14406ecd4bc2d328d2673c125',
    );
  });

  // Rows written before the client IP left the audit log (ADR-0018 O6, T11) may hold an `ip`.
  // Rows written since have `ip: null`. The hash body keeps the `ip` key, so one function verifies both.
  it('verifies a row written before the change and one written after with the same function', () => {
    const before = GOLDEN_EVENT; // ip: '203.0.113.7'
    const after: AuditChainFields = { ...GOLDEN_EVENT, ip: null };

    expect(computeEventHash(before)).toBe(
      'eb7cc6c8266596119df4821c2e5365e7761a30b14406ecd4bc2d328d2673c125',
    );
    // Independent implementation: python3 apps/api/test/support/gen_audit_golden.py ("hash (ip null)").
    expect(computeEventHash(after)).toBe(
      '6592ba8b15d0435cd7e1f594f6fd29892e4dd9c172dd6104c716972d55e9711c',
    );
    expect(canonicalJson(hashedEventBody(after))).toContain('"ip":null');
  });

  it.each([
    ['action', { action: 'document.reject' }],
    ['seq', { seq: 2 }],
    ['ip', { ip: '203.0.113.8' }],
    ['actingForId', { actingForId: '44444444-4444-4444-8444-444444444444' }],
    ['occurredAt', { occurredAt: new Date('2026-12-07T09:30:00.001Z') }],
    ['afterHash', { afterHash: null }],
  ])('changes the hash when %s changes', (_field, change) => {
    expect(computeEventHash({ ...GOLDEN_EVENT, ...change })).not.toBe(
      computeEventHash(GOLDEN_EVENT),
    );
  });

  it('chains: the next hash depends on the previous hash', () => {
    const first = computeEventHash(GOLDEN_EVENT);
    const second = { ...GOLDEN_EVENT, seq: 2, prevHash: first };

    expect(computeEventHash(second)).not.toBe(
      computeEventHash({ ...second, prevHash: '1'.repeat(64) }),
    );
  });
});

describe('chainLockKey', () => {
  it('is stable and differs between tenants', () => {
    const a = chainLockKey('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const b = chainLockKey('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

    expect(a).toBe(chainLockKey('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
    expect(a).not.toBe(b);
    expect(a >= -(2n ** 63n) && a < 2n ** 63n).toBe(true);
  });
});

describe('the owner of a private row', () => {
  const owner = '44444444-4444-4444-8444-444444444444';

  it('leaves the body of a row without one as it was', () => {
    expect(hashedEventBody({ ...GOLDEN_EVENT, privateOrgId: null, releaseKey: null })).toEqual(
      hashedEventBody(GOLDEN_EVENT),
    );
  });

  it('is covered by the hash, so it cannot be changed unnoticed', () => {
    const hashes = [
      GOLDEN_EVENT,
      { ...GOLDEN_EVENT, privateOrgId: owner },
      { ...GOLDEN_EVENT, privateOrgId: owner, releaseKey: owner },
    ].map(computeEventHash);

    expect(new Set(hashes).size).toBe(3);
  });
});
