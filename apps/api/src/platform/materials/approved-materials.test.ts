import { describe, expect, it } from 'vitest';
import { ApprovedMaterialRegistry } from './approved-materials.js';

const nothing = null as never;
const one = { id: 'a', ref: 'SUB-1', titleEn: 'Stone', titleAr: null };
const source = {
  pickable: () => Promise.resolve([one]),
  named: () => Promise.resolve(one),
};

describe('the registry of approved materials', () => {
  it('names nothing while no module registers', async () => {
    const registry = new ApprovedMaterialRegistry();
    expect(await registry.pickable(nothing, nothing, 'p')).toEqual([]);
    expect(await registry.named(nothing, nothing, 'p', 'a')).toBeNull();
  });

  it('answers from the one source, and takes no second', async () => {
    const registry = new ApprovedMaterialRegistry();
    registry.register(source);
    expect(await registry.pickable(nothing, nothing, 'p')).toEqual([one]);
    expect(await registry.named(nothing, nothing, 'p', 'a')).toEqual(one);
    expect(() => {
      registry.register(source);
    }).toThrow('already registered');
  });
});
