import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bodyMac, chainMac, type StoredEntry, verifyChain } from './chat.seals.js';

const key = randomBytes(32);

function chainOf(bodies: readonly (string | null)[]): StoredEntry[] {
  let previous: string | null = null;
  return bodies.map((body, index) => {
    const entry = {
      chainNo: index + 1,
      messageId: `m${index}`,
      revNo: 0,
      senderUserId: 'u1',
      createdAt: new Date(Date.UTC(2027, 0, 1, 8, index)),
      bodyMac: bodyMac(key, `m${index}`, 0, body),
      body,
    };
    previous = chainMac(key, previous, entry);
    return { ...entry, chainMac: previous };
  });
}

const head = (entries: readonly StoredEntry[]) => entries.at(-1)?.chainMac ?? null;

describe('verifyChain', () => {
  const entries = chainOf(['first', 'second', null]);

  it('accepts an untouched chain and an empty one', () => {
    expect(verifyChain(key, entries, head(entries))).toBeNull();
    expect(verifyChain(key, [], null)).toBeNull();
  });

  it.each([
    ['a changed text', { body: 'other' }, 'body'],
    ['a changed sender', { senderUserId: 'u2' }, 'chain'],
    ['a changed time', { createdAt: new Date(0) }, 'chain'],
  ])('finds %s', (_name, change, kind) => {
    const altered = entries.map((entry, i) => (i === 1 ? { ...entry, ...change } : entry));
    expect(verifyChain(key, altered, head(entries))).toEqual({ kind, chainNo: 2 });
  });

  it('finds a dropped entry, also the last one', () => {
    const middle = entries.filter((_, i) => i !== 1);
    expect(verifyChain(key, middle, head(entries))).toEqual({ kind: 'gap', chainNo: 2 });
    expect(verifyChain(key, entries.slice(0, 2), head(entries))).toEqual({ kind: 'head' });
  });

  it('accepts nothing sealed with another key', () => {
    expect(verifyChain(randomBytes(32), entries, head(entries))).toEqual({
      kind: 'body',
      chainNo: 1,
    });
  });
});
