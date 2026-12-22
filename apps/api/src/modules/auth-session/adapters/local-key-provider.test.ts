import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SessionKeyUnavailableError } from '../ports/session-key-provider.port.js';
import { LocalKeyProvider } from './local-key-provider.js';

describe('LocalKeyProvider', () => {
  const provider = new LocalKeyProvider(randomBytes(32));
  const dataKey = randomBytes(32);

  it('round-trips a data key', async () => {
    const wrapped = await provider.wrap(dataKey, 'kid-1');
    expect(wrapped.equals(dataKey)).toBe(false);
    expect((await provider.unwrap(wrapped, 'kid-1')).equals(dataKey)).toBe(true);
  });

  it('uses a fresh IV, so the same key wraps differently each time', async () => {
    const a = await provider.wrap(dataKey, 'kid-1');
    const b = await provider.wrap(dataKey, 'kid-1');
    expect(a.equals(b)).toBe(false);
  });

  it('refuses to unwrap under another context (a key id swap)', async () => {
    const wrapped = await provider.wrap(dataKey, 'kid-1');
    await expect(provider.unwrap(wrapped, 'kid-2')).rejects.toBeInstanceOf(
      SessionKeyUnavailableError,
    );
  });

  it('refuses a tampered or truncated wrapped key', async () => {
    const wrapped = await provider.wrap(dataKey, 'kid-1');
    const tampered = Buffer.from(wrapped);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    await expect(provider.unwrap(tampered, 'kid-1')).rejects.toBeInstanceOf(
      SessionKeyUnavailableError,
    );
    await expect(provider.unwrap(wrapped.subarray(0, 10), 'kid-1')).rejects.toBeInstanceOf(
      SessionKeyUnavailableError,
    );
  });

  it('refuses a provider with a key of the wrong size', () => {
    expect(() => new LocalKeyProvider(randomBytes(16))).toThrow(/32-byte/);
  });

  it('cannot unwrap with a different key-encryption key', async () => {
    const wrapped = await provider.wrap(dataKey, 'kid-1');
    await expect(
      new LocalKeyProvider(randomBytes(32)).unwrap(wrapped, 'kid-1'),
    ).rejects.toBeInstanceOf(SessionKeyUnavailableError);
  });
});
