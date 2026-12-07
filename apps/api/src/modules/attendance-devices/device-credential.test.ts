import { describe, expect, it } from 'vitest';
import {
  credentialAad,
  encodeDeviceSecret,
  formatDeviceKeyId,
  generateDeviceSecret,
  parseDeviceKeyId,
} from './device-credential.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const DEVICE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

describe('device key id', () => {
  it('round-trips and is lower case', () => {
    const keyId = formatDeviceKeyId(TENANT.toUpperCase(), PROJECT, DEVICE);

    expect(keyId).toBe(`pmd1.${TENANT}.${PROJECT}.${DEVICE}`);
    expect(parseDeviceKeyId(keyId)).toEqual({
      tenantId: TENANT,
      projectId: PROJECT,
      deviceId: DEVICE,
    });
  });

  it.each([
    `pmd2.${TENANT}.${PROJECT}.${DEVICE}`,
    `pmd1.${TENANT}.${DEVICE}`,
    `pmd1.${TENANT}.${PROJECT}`,
    `pmd1.${TENANT}.${PROJECT}.${DEVICE}.extra`,
    `pmd1.${TENANT.toUpperCase()}.${PROJECT}.${DEVICE}`,
    `pmd1.${TENANT}.${PROJECT}.not-a-uuid`,
    `pmd1.${TENANT}.${PROJECT}.${DEVICE}\n`,
    '',
  ])('rejects %j', (value) => {
    expect(parseDeviceKeyId(value)).toBeNull();
  });
});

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
