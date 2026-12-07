import { describe, expect, it } from 'vitest';
import { credentialAad, encodeDeviceSecret, generateDeviceSecret } from './device-credential.js';

describe('device secret', () => {
  it('is 32 random bytes, different each time, encoded without padding', () => {
    const one = generateDeviceSecret();
    const two = generateDeviceSecret();

    expect(one).toHaveLength(32);
    expect(one.equals(two)).toBe(false);
    expect(encodeDeviceSecret(one)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('credentialAad', () => {
  it('differs for every id it binds', () => {
    const base = credentialAad('t', 'p', 'd', 'c');

    expect(
      new Set([
        base,
        credentialAad('t2', 'p', 'd', 'c'),
        credentialAad('t', 'p2', 'd', 'c'),
        credentialAad('t', 'p', 'd2', 'c'),
        credentialAad('t', 'p', 'd', 'c2'),
      ]).size,
    ).toBe(5);
  });
});
