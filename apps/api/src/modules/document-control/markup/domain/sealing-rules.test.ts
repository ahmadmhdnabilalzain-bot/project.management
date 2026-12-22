import { describe, expect, it } from 'vitest';
import { layerToSeal } from './sealing-rules.js';

const cloud = { page: 1, kind: 'cloud', geometry: { rect: [0, 0, 1, 1] } } as const;

describe('sealing a draft layer', () => {
  it('seals nothing for an empty draft, so the file never shows as marked up', () => {
    expect(layerToSeal({ schema: 1, annotations: [] })).toBeNull();
  });

  it('seals a draft that has an annotation', () => {
    const draft = {
      schema: 1 as const,
      annotations: [
        { ...cloud, geometry: { rect: [0, 0, 1, 1] as [number, number, number, number] } },
      ],
    };
    expect(layerToSeal(draft)).toBe(draft);
  });
});
