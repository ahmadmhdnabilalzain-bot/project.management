import { describe, expect, it } from 'vitest';
import { empty } from './iso-empty.js';

describe('empty', () => {
  it('zeroes overlapping ranges once, however many there are', async () => {
    const file = Buffer.alloc(8 * 1024 * 1024, 1);
    const ranges = Array.from({ length: 4000 }, (_, i) => ({ from: i, to: file.length }));
    let turns = 0;
    let running = true;
    const count = () => {
      turns += 1;
      if (running) setImmediate(count);
    };
    setImmediate(count);

    const changed = await empty(file, ranges);
    running = false;

    expect(changed).toBe(true);
    expect(file.every((byte) => byte === 0)).toBe(true);
    // Done range by range this would be 32,000 slices.
    expect(turns).toBeLessThan(10);
  });
});
