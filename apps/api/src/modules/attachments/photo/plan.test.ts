import { describe, expect, it } from 'vitest';
import { MAX_PARTS, type Plan, toEmpty, UnreadablePhotoError } from './plan.js';

describe('toEmpty', () => {
  it('refuses a file once it asks for more places than any photo has', () => {
    const plan: Plan = { toEmpty: [], after: [], changed: false, cameraBlocks: 0 };
    for (let i = 0; i < MAX_PARTS; i += 1) toEmpty(plan, i, i + 1);

    expect(() => {
      toEmpty(plan, 0, 1);
    }).toThrow(UnreadablePhotoError);
  });
});
