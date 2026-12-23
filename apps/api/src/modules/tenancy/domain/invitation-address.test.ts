import { describe, expect, it } from 'vitest';
import { hashInvitationAddress, normaliseAddress } from './invitation-address.js';

const KEY_BYTES = 32;
const FIRST_KEY = 1;
const SECOND_KEY = 2;

const key = (fill: number) => ({
  keyId: 'k',
  tenantId: 't',
  subjectId: 's',
  keyMaterial: new Uint8Array(KEY_BYTES).fill(fill),
});

describe('the address of an invitation', () => {
  it.each([
    ['  Person@Example.TEST ', 'person@example.test'],
    ['ÉLODIE@example.test', 'élodie@example.test'],
    // Decomposed and composed forms of one address are one address.
    ['e\u0301lodie@example.test', '\u00e9lodie@example.test'],
  ])('reads %j as %j', (typed, normalised) => {
    expect(normaliseAddress(typed)).toBe(normalised);
  });

  it('hashes the same address the same way, whatever way it was typed', () => {
    expect(hashInvitationAddress(key(FIRST_KEY), ' Person@Example.test')).toBe(
      hashInvitationAddress(key(FIRST_KEY), 'person@example.test'),
    );
    // A SHA-256 in hex: matches 64 characters of 0-9a-f, not 'person@example.test'.
    expect(hashInvitationAddress(key(FIRST_KEY), 'person@example.test')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('tells two addresses apart, and the same address under two keys', () => {
    const hash = hashInvitationAddress(key(FIRST_KEY), 'person@example.test');
    expect(hashInvitationAddress(key(FIRST_KEY), 'other@example.test')).not.toBe(hash);
    expect(hashInvitationAddress(key(SECOND_KEY), 'person@example.test')).not.toBe(hash);
  });

  it('leaves the data key as it was, for its owner to wipe', () => {
    const dataKey = key(SECOND_KEY);
    hashInvitationAddress(dataKey, 'person@example.test');
    expect([...dataKey.keyMaterial]).toEqual([...key(SECOND_KEY).keyMaterial]);
  });
});
