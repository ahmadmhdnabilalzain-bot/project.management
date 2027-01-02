import { describe, expect, it } from 'vitest';
import { MemoryStore } from './memory-store';
import { sealable } from './sealable';
import { SignedOutError } from './session';

describe('the store of an installation at sign-out', () => {
  it('is emptied after the writes on their way, and takes no more', async () => {
    const inner = new MemoryStore();
    const write = inner.write.bind(inner);
    let arrive: () => void = () => undefined;
    inner.write = (key, value) =>
      new Promise<void>((resolve) => {
        arrive = () => void write(key, value).then(resolve);
      });
    const { store, destroy } = sealable(inner);
    const onTheWay = store.write('sheet:d', 'x');

    const destroyed = destroy();
    await expect(store.write('drawing:d', 'y')).rejects.toBeInstanceOf(SignedOutError);
    arrive();
    await Promise.all([onTheWay, destroyed]);

    expect(await inner.keys('')).toEqual([]);
  });
});
